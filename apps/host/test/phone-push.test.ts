import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { ENV_PHONE_LOOPBACK_PAIRING, FINISH_NOTICE, PHONE_REMOTE } from '@idx/protocol/config';
import { RpcErrorCode, createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import type { PhoneTailscale } from '@idx/protocol/schemas';
import { checkPush, makeReceiver, subscriptionFor, type Receiver } from '../../../scripts/live/fake-push.mjs';
import { openDatabase } from '../src/db/database.js';
import { alertKindOf, alertState } from '../src/phone/phone-push.js';
import { WebPushChannel } from '../src/phone/push-channels.js';
import { PhoneStore } from '../src/phone/phone-store.js';
import { guardCall } from '../src/phone/guard.js';
import { PushSender, endpointAllowed, generateVapidKeys, topicFor, vapidKeysValid, type PushRequest } from '../src/phone/web-push.js';
import { startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';
import { waitFor } from './helpers.js';

const APPLE = 'https://web.push.apple.com/QGuQ-test-subscription';
const asCheck = (r: PushRequest) => ({ url: r.url, headers: r.headers, body: r.body });

describe('web push (RFC 8291 / 8292) on node:crypto', () => {
  it('encrypts so only the subscription can read it, with a valid VAPID JWT and the headers a push service requires', () => {
    const keys = generateVapidKeys();
    expect(vapidKeysValid(keys)).toBe(true);
    const phone = makeReceiver();
    const t = Date.UTC(2026, 9, 27, 12);
    const req = new PushSender(keys, () => t).build(subscriptionFor(phone, APPLE), 'https://mac.tail1234.ts.net', { hello: 'phone' }, { urgency: 'high', topic: topicFor('chat:1') });
    const r = checkPush(asCheck(req), phone, t);
    expect(r).toMatchObject({ ok: true, payload: { hello: 'phone' }, claims: { aud: 'https://web.push.apple.com', sub: 'https://mac.tail1234.ts.net' } });
    expect(r.claims!.exp - t / 1000).toBeLessThanOrEqual(24 * 3600);
    expect(req.headers).toMatchObject({ 'Content-Encoding': 'aes128gcm', TTL: String(PHONE_REMOTE.push.ttlSec), Urgency: 'high' });
    expect(req.headers.Authorization).toContain(`k=${keys.publicKey}`);
    expect(req.body.includes(Buffer.from('phone'))).toBe(false);
    // Another phone's keys cannot read it.
    expect(checkPush(asCheck(req), makeReceiver(), t)).toMatchObject({ ok: false, problem: 'decrypt' });
  });

  it('the fake push service refuses wrong shapes (tampered body, wrong audience, no TTL, expired JWT)', () => {
    const keys = generateVapidKeys();
    const phone = makeReceiver();
    const t = Date.UTC(2026, 9, 27, 12);
    const req = new PushSender(keys, () => t).build(subscriptionFor(phone, APPLE), 'https://mac.ts.net', { a: 1 }, { urgency: 'normal', topic: 'x' });
    const body = Buffer.from(req.body);
    body[body.length - 1] = body[body.length - 1]! ^ 1;
    expect(checkPush({ ...asCheck(req), body }, phone, t).problem).toBe('decrypt');
    expect(checkPush({ ...asCheck(req), url: 'https://fcm.googleapis.com/x' }, phone, t).problem).toBe('jwt aud');
    const { TTL: _ttl, ...noTtl } = req.headers;
    expect(checkPush({ ...asCheck(req), headers: noTtl }, phone, t).problem).toBe('ttl');
    expect(checkPush(asCheck(req), phone, t + 25 * 3600_000).problem).toBe('jwt exp');
    expect(checkPush({ ...asCheck(req), headers: { ...req.headers, Authorization: req.headers.Authorization!.replace(/k=.*/, `k=${generateVapidKeys().publicKey}`) } }, phone, t).problem).toBe('jwt signature');
  });

  it('sends only to a known push service over https', () => {
    for (const ok of [APPLE, 'https://api.push.apple.com/x', 'https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x']) expect(endpointAllowed(ok)).toBe(true);
    for (const bad of ['http://web.push.apple.com/x', 'https://push.apple.com.evil.example/x', 'https://evil.example/web.push.apple.com', 'https://u:p@web.push.apple.com/x',
      'https://web.push.apple.com:8443/x', 'https://127.0.0.1/x', 'file:///etc/passwd', 'not a url', 'https://.push.apple.com/x']) expect(endpointAllowed(bad)).toBe(false);
    expect(endpointAllowed('http://127.0.0.1:9999/push/a', 'http://127.0.0.1:9999')).toBe(true);
    expect(endpointAllowed('http://127.0.0.1:9998/push/a', 'http://127.0.0.1:9999')).toBe(false);
  });
});

describe('phone alert settings', () => {
  it('fill in the defaults and say when something differs from them', () => {
    expect(alertState(undefined)).toEqual({ subscribed: false, channels: [], enabled: true, kinds: PHONE_REMOTE.push.defaults.kinds, custom: false });
    expect(alertState({ kinds: { finished: false } })).toMatchObject({ custom: true, kinds: { approval: true, finished: false } });
    expect(alertState({ enabled: false }).custom).toBe(true);
    expect(alertKindOf('permission')).toBe('approval');
    expect(alertKindOf('question')).toBe('approval');
    expect(alertKindOf('done')).toBe('finished');
    expect(alertKindOf('error')).toBe('failed');
  });

  it('ticket 506: the Supervisor is an alert kind with its own switch, words and urgency', () => {
    const P = PHONE_REMOTE.push;
    expect(P.kinds).toContain('supervisor');
    for (const k of P.kinds) {
      expect(P.copy.state[k]).toBeTruthy();
      expect(P.copy.kindLabel[k]).toBeTruthy();
      expect(P.urgency[k]).toBeTruthy();
    }
    expect(alertState({ kinds: { supervisor: false } })).toMatchObject({ custom: true, kinds: { supervisor: false, approval: true } });
    expect(alertState(undefined).kinds.supervisor).toBe(true);
  });

  it('a phone can only ever act on its own alerts (the device id comes from its cookie, never the params)', async () => {
    const g = await guardCall('phone.alerts.set', { deviceId: 'someone-else', enabled: false }, { folders: async () => [], caller: { deviceId: 'me', origin: 'https://mac.ts.net' } });
    expect(g).toEqual({ ok: true, params: { deviceId: 'me', enabled: false } });
    const s = await guardCall('phone.alerts.subscribe', { deviceId: 'x', origin: 'https://evil.example', subscription: {} }, { folders: async () => [], caller: { deviceId: 'me', origin: 'https://mac.ts.net' } });
    expect(s).toMatchObject({ ok: true, params: { deviceId: 'me', origin: 'https://mac.ts.net' } });
    expect((await guardCall('phone.alerts.get', {}, { folders: async () => [] })).ok).toBe(false);
  });

  it('a channel (Web Push) checks what a phone sends and stores only the target; subscriptions are kept per channel', () => {
    const c = new WebPushChannel({ keys: generateVapidKeys, now: () => 0 });
    const t = c.accept(subscriptionFor(makeReceiver(), APPLE), { origin: 'https://mac.ts.net' });
    expect(Object.keys(t).sort()).toEqual(['endpoint', 'keys', 'subject']);
    expect(c.read(t)).toEqual(t);
    expect(c.read({ endpoint: 1 })).toBeNull();
    expect(() => c.accept({ endpoint: 'https://evil.example/x', keys: {} }, {})).toThrow();
    expect(alertState({ subscriptions: { webpush: t } })).toMatchObject({ subscribed: true, channels: ['webpush'] });
    expect(alertState({ subscriptions: { someday: {} } })).toMatchObject({ subscribed: false, channels: [] });
    // IDX-1134: an fcm row keeps the phone subscribed for delivery, and is not a channel an older phone decodes.
    expect(alertState({ subscriptions: { fcm: { token: 'ExponentPushToken[abcdefghij1234]', platform: 'android' } } })).toEqual(
      expect.objectContaining({ subscribed: true, channels: [] }),
    );
    expect(alertState({ subscriptions: { webpush: t, fcm: { token: 'ExponentPushToken[abcdefghij1234]', platform: 'android' } } }).channels).toEqual(['webpush']);
  });

  it('the VAPID key is made once and kept', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-vapid-'));
    const db = openDatabase(join(dir, 'idx.db'));
    try {
      const store = new PhoneStore(db);
      const a = store.vapid(generateVapidKeys, vapidKeysValid);
      expect(store.vapid(generateVapidKeys, vapidKeysValid)).toEqual(a);
      expect(Buffer.from(a.publicKey, 'base64url')).toHaveLength(65);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---------- end to end: a real host and gateway, a fake phone, a fake push service (no real push call) ----------

const freePort = (): Promise<number> => new Promise((ok, fail) => {
  const s = createServer();
  s.once('error', fail);
  s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); });
});

function post(port: number, path: string, body: string): Promise<{ status: number; cookie: string }> {
  return new Promise((ok, fail) => {
    const r = request({ host: '127.0.0.1', port, method: 'POST', path, headers: { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' } }, (res) => {
      res.resume();
      res.on('end', () => ok({ status: res.statusCode ?? 0, cookie: String(res.headers['set-cookie'] ?? '').split(';')[0]! }));
    });
    r.on('error', fail);
    r.end(body);
  });
}

describe('phone alerts end to end', () => {
  let dataDir: string;
  let host: RunningHost | null = null;
  let desk: RpcClient | null = null;
  const sockets: WebSocket[] = [];
  const fakes = new Map<string, FakeDriver>();
  const receivers = new Map<string, Receiver>();
  let pushes: Array<{ endpoint: string; payload: Record<string, unknown>; headers: Record<string, string> }> = [];
  let refused: string[] = [];
  let answer = 201;
  const tailscale = async (port: number): Promise<PhoneTailscale> => ({ installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(port) });

  beforeEach(async () => {
    dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-phone-push-')));
    const phoneDir = join(dataDir, 'phone-dist');
    mkdirSync(phoneDir, { recursive: true });
    writeFileSync(join(phoneDir, 'index.html'), '<!doctype html><title>phone app</title>');
    writeFileSync(join(phoneDir, 'sw.js'), 'self.addEventListener("push", () => {});');
    pushes = [];
    refused = [];
    answer = 201;
    process.env[ENV_PHONE_LOOPBACK_PAIRING] = '1';
    process.env[FINISH_NOTICE.envSettleMs] = '20';
    host = await startHost({
      dataDir, eagerResume: 0, log: () => undefined, phoneDir, phoneTailscale: tailscale,
      drivers: { claude: (sessionId) => { const d = new FakeDriver(sessionId, { autoReply: true, permissionPrefix: '!permission', holdPrefix: '!hold' }); fakes.set(sessionId, d); return d; } },
      phonePushTransport: async (req) => {
        const r = checkPush({ url: req.url, headers: req.headers, body: req.body }, receivers.get(req.url)!);
        if (!r.ok) { refused.push(r.problem!); return { status: 400, body: r.problem! }; }
        pushes.push({ endpoint: req.url, payload: r.payload!, headers: r.headers! });
        return { status: answer, body: '' };
      },
    });
    desk = createRpcClient(new WebSocket(host.url));
    await desk.ready;
  });
  afterEach(async () => {
    delete process.env[ENV_PHONE_LOOPBACK_PAIRING];
    delete process.env[FINISH_NOTICE.envSettleMs];
    for (const w of sockets.splice(0)) { try { w.terminate(); } catch { /* never opened */ } }
    desk?.close();
    await host?.close();
    host = null;
    fakes.clear();
    receivers.clear();
    rmSync(dataDir, { recursive: true, force: true });
  });

  /** Pairs a phone and opens its socket; returns its RPC client and its device id. */
  async function phone(port: number, name: string): Promise<{ c: RpcClient; id: string }> {
    const p = await desk!.call('phone.startPairing', { via: 'tailscale' });
    const r = await post(port, '/api/pair', JSON.stringify({ code: p.code, name }));
    expect(r.status).toBe(200);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { origin: `http://127.0.0.1:${port}`, cookie: r.cookie } });
    sockets.push(ws);
    const c = createRpcClient(ws);
    await c.ready;
    const id = (await desk!.call('phone.status', {})).devices.find((d) => d.name === name)!.id;
    return { c, id };
  }

  async function subscribe(c: RpcClient, name: string): Promise<string> {
    const endpoint = `${APPLE}-${name}`;
    const rec = makeReceiver();
    receivers.set(endpoint, rec);
    const a = await c.call('phone.alerts.subscribe', { deviceId: 'ignored', subscription: subscriptionFor(rec, endpoint) });
    expect(a.subscribed).toBe(true);
    return endpoint;
  }

  /** Every alert already on its way has arrived (they are sent without waiting). IDX-690: waits on the sends themselves, not 100 ms. */
  const settle = (): Promise<void> => host!.context.phone.push.idle();
  /** Polls an async check (RPC) until it holds. */
  const until = async (fn: () => Promise<boolean>, timeoutMs = 3000): Promise<void> => {
    const start = Date.now();
    while (!(await fn())) {
      if (Date.now() - start > timeoutMs) throw new Error('until timed out');
      await new Promise((r) => { setTimeout(r, 20); });
    }
  };
  const statusOf = async (id: string) => (await desk!.call('session.list', {})).find((x) => x.id === id)?.status;

  it('alerts a subscribed phone when a chat waits, finishes, fails or is stopped; the text is names and state only', async () => {
    const port = await freePort();
    await desk!.call('phone.configure', { enabled: true, port });
    const { c, id } = await phone(port, 'iPhone');
    const before = await c.call('phone.alerts.get', { deviceId: id });
    expect(before).toMatchObject({ deviceId: id, subscribed: false, enabled: true, custom: false });
    expect(Buffer.from(before.publicKey, 'base64url')).toHaveLength(65);
    const endpoint = await subscribe(c, 'a');

    const project = await desk!.call('project.createSandbox', { name: 'Alpha', asProject: true });
    const s = await desk!.call('session.create', { projectId: project.id, kind: 'claude', title: 'Fix login' });
    const secret = 'my password is hunter2';
    await desk!.call('session.send', { id: s.id, input: { text: `!permission ${secret}` } });
    await waitFor(() => pushes.find((p) => p.payload.kind === 'approval'));
    const approval = pushes.find((p) => p.payload.kind === 'approval')!;
    expect(approval.endpoint).toBe(endpoint);
    expect(approval.payload).toMatchObject({ v: 1, title: project.name, url: PHONE_REMOTE.push.chatUrl(s.id), sessionId: s.id, tag: `chat:${s.id}` });
    expect(approval.payload.body).toBe(`${(await desk!.call('session.list', {})).find((x) => x.id === s.id)!.title} · ${PHONE_REMOTE.push.copy.state.approval}`);
    expect(approval.headers.urgency).toBe('high');
    expect(JSON.stringify(pushes)).not.toContain('hunter2');

    const pending = (await desk!.call('session.messages', { id: s.id })).pendingPermissions[0]!;
    await desk!.call('session.answerPermission', { id: s.id, permissionId: pending.id, decision: 'allow' });
    await waitFor(() => pushes.find((p) => p.payload.kind === 'finished'), 5000);

    // Stopped on the Mac: "Stopped". Stopped from the phone itself: no alert.
    await desk!.call('session.send', { id: s.id, input: { text: '!hold keep going' } });
    await waitFor(() => (fakes.get(s.id)!.status === 'working' ? true : undefined));
    await desk!.call('session.interrupt', { id: s.id });
    await waitFor(() => pushes.find((p) => p.payload.kind === 'stopped'));
    const s2 = await desk!.call('session.create', { projectId: project.id, kind: 'claude' });
    await desk!.call('session.send', { id: s2.id, input: { text: '!hold keep going' } });
    await waitFor(() => (fakes.get(s2.id)?.status === 'working' ? true : undefined));
    await c.call('session.interrupt', { id: s2.id });
    await until(async () => (await statusOf(s2.id)) !== 'working');
    await settle();
    expect(pushes.filter((p) => p.payload.sessionId === s2.id && p.payload.kind === 'stopped')).toHaveLength(0);

    fakes.get(s.id)!.crash('boom: secret detail');
    await waitFor(() => pushes.find((p) => p.payload.kind === 'failed'));
    expect(JSON.stringify(pushes)).not.toContain('secret detail');
    expect(refused).toEqual([]);
    expect((await desk!.call('phone.status', {})).devices[0]!.alerts).toMatchObject({ subscribed: true, enabled: true });
  });

  it('IDX-747 P6: a chat hitting a usage limit alerts the phone only while Labs > Phone usage is on, with names and state only', async () => {
    const port = await freePort();
    await desk!.call('phone.configure', { enabled: true, port });
    const { c, id } = await phone(port, 'iPhone');
    await subscribe(c, 'a');
    const project = await desk!.call('project.createSandbox', { name: 'Alpha', asProject: true });
    const s = await desk!.call('session.create', { projectId: project.id, kind: 'claude', title: 'Fix login' });
    const notice = (mid: string, detail: string) => ({ type: 'message', message: { id: mid, sessionId: s.id, role: 'system', ts: 1, parts: [{ type: 'notice', kind: 'limit', title: 'Usage limit reached', detail, limitStatus: 'rejected' }] } });
    const push = host!.context.phone.push;

    await desk!.call('labs.set', { id: 'phone.usage', state: 'off' });
    expect((await c.call('phone.usage', {})).enabled).toBe(true);
    push.observe('session.event', { sessionId: s.id, event: notice('limit:2', 'weekly cap hunter2') });
    await settle();
    const alert = pushes.find((p) => p.payload.kind === 'limit')!;
    expect(alert.payload).toMatchObject({ title: project.name, url: PHONE_REMOTE.push.chatUrl(s.id), sessionId: s.id });
    expect(alert.payload.body).toBe(`Fix login · ${PHONE_REMOTE.push.copy.state.limit}`);
    expect(alert.headers.urgency).toBe('high');
    expect(JSON.stringify(pushes)).not.toContain('hunter2');
    // The same notice row written again is one alert; the per-kind switch turns the kind off.
    push.observe('session.event', { sessionId: s.id, event: notice('limit:2', 'again') });
    await settle();
    expect(pushes.filter((p) => p.payload.kind === 'limit')).toHaveLength(1);
    await c.call('phone.alerts.set', { deviceId: id, kinds: { limit: false } });
    push.observe('session.event', { sessionId: s.id, event: notice('limit:3', 'x') });
    await settle();
    expect(pushes.filter((p) => p.payload.kind === 'limit')).toHaveLength(1);
  });

  it('IDX-916: a Bypass chat running something risky alerts the phone once per batch with the kinds only (never the command); the per-kind switch turns it off', async () => {
    const port = await freePort();
    await desk!.call('phone.configure', { enabled: true, port });
    const { c, id } = await phone(port, 'iPhone');
    await subscribe(c, 'a');
    const project = await desk!.call('project.createSandbox', { name: 'Alpha', asProject: true });
    const s = await desk!.call('session.create', { projectId: project.id, kind: 'claude', title: 'Ship it', permissionMode: 'bypass' });
    const push = host!.context.phone.push;
    expect(push.bypassAlert(s.id, 'Ran in Bypass: Publish or deploy')).toBe(true);
    await settle();
    const alert = pushes.find((p) => p.payload.kind === 'bypass')!;
    expect(alert.payload).toMatchObject({ title: project.name, body: 'Ship it · Ran in Bypass: Publish or deploy', url: PHONE_REMOTE.push.chatUrl(s.id), sessionId: s.id });
    expect(alert.headers.urgency).toBe('normal');
    await c.call('phone.alerts.set', { deviceId: id, kinds: { bypass: false } });
    expect(push.bypassAlert(s.id, 'Ran in Bypass: Spend money')).toBe(false);
    await settle();
    expect(pushes.filter((p) => p.payload.kind === 'bypass')).toHaveLength(1);
    // The "off" is still there when the stored row is read again (a kind the store does not know is stripped on read).
    expect((await c.call('phone.alerts.get', { deviceId: id })).kinds.bypass).toBe(false);
  });

  it('IDX-747 P6: phone.usage lists every account, with Unknown (no windows) where nothing was reported, labels and no ids', async () => {
    const port = await freePort();
    await desk!.call('phone.configure', { enabled: true, port });
    const { c } = await phone(port, 'iPhone');
    await desk!.call('labs.set', { id: 'phone.usage', state: 'on' });
    const first = (await desk!.call('profile.list', {}))[0]!;
    const out0 = await c.call('phone.usage', {});
    expect(out0.enabled).toBe(true);
    expect(out0.accounts.find((a) => a.label === first.label)).toMatchObject({ windows: [] });
    expect(out0.accounts.find((a) => a.label === first.label)).not.toHaveProperty('reportedAt');
    host!.context.accounts.recordUsage(first.id, { rateLimitType: 'seven_day', utilization: 0.42, resetsAt: 2_000_000_000, status: 'allowed' });
    const out = await c.call('phone.usage', {});
    const acct = out.accounts.find((a) => a.label === first.label)!;
    expect(acct.windows.length).toBeGreaterThan(0);
    expect(JSON.stringify(out)).not.toContain(first.id);
  });

  it('per phone and per kind switches, Reset, and a test alert', async () => {
    const port = await freePort();
    await desk!.call('phone.configure', { enabled: true, port });
    const a = await phone(port, 'A');
    const b = await phone(port, 'B');
    await subscribe(a.c, 'a');
    const endpointB = await subscribe(b.c, 'b');
    // B turns off "finished"; Settings turns off alerts for A altogether.
    const bOff = await b.c.call('phone.alerts.set', { deviceId: a.id, kinds: { finished: false } });
    expect(bOff).toMatchObject({ deviceId: b.id, custom: true, kinds: { finished: false, approval: true } });
    expect((await a.c.call('phone.alerts.get', { deviceId: b.id })).kinds.finished).toBe(true);
    await desk!.call('phone.alerts.set', { deviceId: a.id, enabled: false });

    const project = await desk!.call('project.createSandbox', { asProject: true });
    const s = await desk!.call('session.create', { projectId: project.id, kind: 'claude' });
    await desk!.call('session.send', { id: s.id, input: { text: '!permission rm -rf build' } });
    await waitFor(() => pushes.find((p) => p.payload.kind === 'approval'));
    // IDX-1183: nothing answers it by itself (it used to be allowed at once when nobody was at the Mac); the person allows it, then the turn finishes.
    const pending = (await desk!.call('session.messages', { id: s.id, limit: 1 })).pendingPermissions;
    await desk!.call('session.answerPermission', { id: s.id, permissionId: pending[0]!.id, decision: 'allow' });
    await until(async () => (await statusOf(s.id)) === 'done');
    await settle();
    expect(pushes.map((p) => `${p.endpoint === endpointB ? 'B' : 'A'}:${p.payload.kind}`)).toEqual(['B:approval']);

    const reset = await b.c.call('phone.alerts.set', { deviceId: b.id, reset: true });
    expect(reset).toMatchObject({ custom: false, subscribed: true, kinds: PHONE_REMOTE.push.defaults.kinds });
    const t = await desk!.call('phone.alerts.test', { deviceId: b.id });
    expect(t).toEqual({ sent: true, status: 201 });
    expect(pushes.at(-1)!.payload).toMatchObject({ kind: 'test', body: PHONE_REMOTE.push.copy.testBody });
    expect((await desk!.call('phone.alerts.test', { deviceId: a.id })).sent).toBe(true); // a test goes even with alerts off
  });

  it('refuses a subscription that is not a push service, drops one the service says is gone, and Remove deletes it', async () => {
    const port = await freePort();
    await desk!.call('phone.configure', { enabled: true, port });
    const { c, id } = await phone(port, 'iPhone');
    const rec = makeReceiver();
    for (const endpoint of ['https://evil.example/collect', `http://127.0.0.1:${port}/api/pair`, 'http://web.push.apple.com/x']) {
      await expect(c.call('phone.alerts.subscribe', { deviceId: id, subscription: subscriptionFor(rec, endpoint) })).rejects.toMatchObject({ code: RpcErrorCode.Forbidden });
    }
    await expect(c.call('phone.alerts.subscribe', { deviceId: id, subscription: { endpoint: APPLE, keys: { p256dh: 'short', auth: 'x' } } as never })).rejects.toBeTruthy();

    await subscribe(c, 'gone');
    answer = 410;
    expect(await desk!.call('phone.alerts.test', { deviceId: id })).toEqual({ sent: false, status: 410 });
    expect(await desk!.call('phone.alerts.get', { deviceId: id })).toMatchObject({ subscribed: false, problem: 'gone' });

    answer = 201;
    await subscribe(c, 'again');
    expect((await c.call('phone.alerts.get', { deviceId: id })).problem).toBeUndefined();
    await desk!.call('phone.revoke', { deviceId: id });
    await expect(desk!.call('phone.alerts.get', { deviceId: id })).rejects.toMatchObject({ code: RpcErrorCode.NotFound });
    expect(JSON.stringify(await desk!.call('phone.status', {}))).not.toContain('again');
    const count = pushes.length;
    const project = await desk!.call('project.createSandbox', { asProject: true });
    const s = await desk!.call('session.create', { projectId: project.id, kind: 'claude' });
    await desk!.call('session.send', { id: s.id, input: { text: 'hello' } });
    await until(async () => (await statusOf(s.id)) === 'done');
    await settle();
    expect(pushes.length).toBe(count);
  });

  it('ticket 1819: a phone can remove only itself; another phone and its own row behave', async () => {
    const port = await freePort();
    await desk!.call('phone.configure', { enabled: true, port });
    const a = await phone(port, 'Phone A');
    const b = await phone(port, 'Phone B');
    // The id in the params is replaced by the calling phone: A naming B removes A, never B.
    expect(await a.c.call('phone.forgetSelf', { deviceId: b.id })).toEqual({ ok: true });
    await until(async () => !(await desk!.call('phone.status', {})).devices.some((d) => d.id === a.id));
    const left = (await desk!.call('phone.status', {})).devices.map((d) => d.id);
    expect(left).toEqual([b.id]);
  });

  it('serves the service worker without pairing (it holds no data)', async () => {
    const port = await freePort();
    await desk!.call('phone.configure', { enabled: true, port });
    const status = await new Promise<number>((ok, fail) => {
      const r = request({ host: '127.0.0.1', port, method: 'GET', path: '/sw.js', headers: { host: `127.0.0.1:${port}` } }, (res) => { res.resume(); ok(res.statusCode ?? 0); });
      r.on('error', fail);
      r.end();
    });
    expect(status).toBe(200);
  });
});
