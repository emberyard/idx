import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { ENV_PHONE_LOOPBACK_PAIRING, PHONE_REMOTE } from '@idx/protocol/config';
import { RpcErrorCode, createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import type { PhoneTailscale } from '@idx/protocol/schemas';
import { openDatabase } from '../src/db/database.js';
import { listPhoneFolders } from '../src/phone/folders.js';
import { GUARD_COPY, guardCall } from '../src/phone/guard.js';
import { PairingCodes, TokenBucket, normalizeCode } from '../src/phone/pairing.js';
import { PhoneStore } from '../src/phone/phone-store.js';
import { probeTailscale } from '../src/phone/tailscale.js';
import { startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';
import { waitFor } from './helpers.js';

const noFolders = { folders: async () => [] as string[] };

describe('phone pairing codes', () => {
  it('work once, only the newest, and expire', () => {
    let t = 1000;
    const p = new PairingCodes(() => t);
    const first = p.issue();
    const second = p.issue();
    expect(first.code).toHaveLength(PHONE_REMOTE.pairing.codeLength);
    expect(p.consume(first.code, 'a')).toBe('wrong');
    expect(p.consume(second.code.toLowerCase().replace(/(.{4})/, '$1-'), 'a')).toBe('ok');
    expect(p.consume(second.code, 'a')).toBe('wrong');
    const third = p.issue();
    t += PHONE_REMOTE.pairing.ttlMs + 1;
    expect(p.consume(third.code, 'a')).toBe('expired');
  });

  it('refuse every attempt after too many wrong codes, per address and in total', () => {
    let t = 0;
    const p = new PairingCodes(() => t);
    const { code } = p.issue();
    for (let i = 0; i < PHONE_REMOTE.pairing.failuresPerAddress; i += 1) expect(p.consume('ZZZZZZZZ', 'bad')).toBe('wrong');
    expect(p.consume(code, 'bad')).toBe('limited');
    expect(p.consume(code, 'good')).toBe('ok');
    p.issue();
    for (let i = 0; i < PHONE_REMOTE.pairing.failuresTotal; i += 1) p.consume('ZZZZZZZZ', `addr-${i}`);
    const again = p.issue();
    expect(p.consume(again.code, 'fresh')).toBe('limited');
    t += PHONE_REMOTE.pairing.failureWindowMs + 1;
    expect(p.consume(p.issue().code, 'fresh')).toBe('ok');
  });

  it('normalise typed codes', () => {
    expect(normalizeCode(' ab cd-23 45 ')).toBe('ABCD2345');
  });

  it('token bucket spends a burst then refills', () => {
    let t = 0;
    const b = new TokenBucket(2, 3, () => t);
    expect([b.take(), b.take(), b.take(), b.take()]).toEqual([true, true, true, false]);
    t += 500;
    expect(b.take()).toBe(true);
    expect(b.take()).toBe(false);
  });
});

describe('phone guard', () => {
  it('refuses every method outside the allow-list', async () => {
    for (const m of ['settings.set', 'phone.revoke', 'phone.configure', 'phone.startPairing', 'terminal.open', 'session.runShell', 'files.read', 'account.delete', 'secrets.provide', 'safety.set']) {
      expect(await guardCall(m, {}, noFolders)).toEqual({ ok: false, message: GUARD_COPY.method });
    }
  });

  it('keeps new chats to safe modes, real chat kinds and no first use of a billed account', async () => {
    expect(await guardCall('session.create', { projectId: 'p', kind: 'shell' }, noFolders)).toMatchObject({ ok: false, message: GUARD_COPY.kind });
    expect(await guardCall('session.create', { projectId: 'p', kind: 'claude', permissionMode: 'bypass' }, noFolders)).toMatchObject({ ok: false, message: GUARD_COPY.mode });
    expect(await guardCall('session.create', { projectId: 'p', kind: 'claude', permissionMode: 'dont-ask' }, noFolders)).toMatchObject({ ok: false });
    expect(await guardCall('session.create', { projectId: 'p', kind: 'claude', deferStart: true }, noFolders)).toMatchObject({ ok: false, message: GUARD_COPY.deferStart });
    expect(await guardCall('session.create', { projectId: 'p', kind: 'claude', meteredConsent: true }, noFolders)).toMatchObject({ ok: false, message: GUARD_COPY.metered });
    expect(await guardCall('session.create', { projectId: 'p', kind: 'gemini', chatOptions: { fastMode: true } }, noFolders))
      .toEqual({ ok: true, params: { projectId: 'p', kind: 'gemini', permissionMode: PHONE_REMOTE.defaultMode } });
    expect(await guardCall('session.answerPermission', { id: 's', permissionId: 'x', decision: 'allow', mode: 'bypass' }, noFolders)).toMatchObject({ ok: false });
    expect(await guardCall('session.answerPermission', { id: 's', permissionId: 'x', decision: 'allow', mode: 'plan' }, noFolders)).toMatchObject({ ok: true });
  });

  it('never passes a Mac file path from a phone', async () => {
    expect(await guardCall('session.send', { id: 's', input: { text: 'hi', images: ['/etc/passwd'] } }, noFolders)).toMatchObject({ ok: false, message: GUARD_COPY.images });
    expect(await guardCall('session.send', { id: 's', input: { text: 'hi', images: [] } }, noFolders)).toEqual({ ok: true, params: { id: 's', input: { text: 'hi' } } });
    const folders = { folders: async () => ['/Users/me/code/app'] };
    expect(await guardCall('project.create', { path: '/etc' }, folders)).toMatchObject({ ok: false, message: GUARD_COPY.folder });
    expect(await guardCall('project.create', { path: '/Users/me/code/app' }, folders)).toMatchObject({ ok: true });
    expect(await guardCall('project.createSandbox', { name: 'x', asProject: false, gitInit: false }, noFolders)).toEqual({ ok: true, params: { name: 'x', asProject: true, gitInit: true } });
  });
});

describe('phone folders and Tailscale', () => {
  let root: string;
  beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-phone-folders-'))); });
  afterEach(() => { rmSync(root, { recursive: true, force: true }); });

  it('offers the siblings of existing projects, never hidden folders or projects', () => {
    const code = join(root, 'code');
    for (const d of ['app', 'site', '.secret', 'tool']) mkdirSync(join(code, d), { recursive: true });
    mkdirSync(join(code, 'site', '.git'));
    writeFileSync(join(code, 'notes.txt'), 'x');
    const list = listPhoneFolders([join(code, 'app')], root);
    expect(list.map((f) => f.name).sort()).toEqual(['site', 'tool']);
    expect(list.find((f) => f.name === 'site')?.git).toBe(true);
    expect(listPhoneFolders([], root)).toEqual([]);
  });

  it('reads Tailscale without changing it', async () => {
    const calls: string[][] = [];
    const missing = await probeTailscale(1234, { exists: () => false, run: async () => null });
    expect(missing).toEqual({ installed: false, running: false, serveCommand: 'tailscale serve --bg --https=443 http://127.0.0.1:1234' });
    const ready = await probeTailscale(1234, {
      exists: (p) => p === PHONE_REMOTE.tailscale.cliPaths[0],
      run: async (_f, args) => {
        calls.push([...args]);
        return args[0] === 'status' ? JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'mac.tail1.ts.net.' } }) : JSON.stringify({ Web: { 'mac.tail1.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:1234' } } } } });
      },
    });
    expect(ready).toMatchObject({ installed: true, running: true, dnsName: 'mac.tail1.ts.net', serving: true });
    expect(calls).toEqual([['status', '--json'], ['serve', 'status', '--json']]);
  });
});

describe('phone store', () => {
  it('keeps only a hash of each device token and finds the device by it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-phone-store-'));
    const db = openDatabase(join(dir, 'idx.db'));
    try {
      const store = new PhoneStore(db);
      expect(store.config()).toEqual({ enabled: false, lan: false, port: PHONE_REMOTE.defaultPort });
      const added = store.add('iPhone', 1)!;
      const dump = JSON.stringify(db.prepare('SELECT * FROM settings').all());
      expect(dump).not.toContain(added.token);
      expect(store.find(added.token)?.id).toBe(added.device.id);
      expect(store.find(`${added.token.slice(0, -1)}0`)).toBeNull();
      expect(store.find('')).toBeNull();
      for (let i = 1; i < PHONE_REMOTE.maxDevices; i += 1) store.add(`p${i}`, 1);
      expect(store.add('one too many', 1)).toBeNull();
      expect(store.remove(added.device.id)).toBe(true);
      expect(store.find(added.token)).toBeNull();
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---------- end to end: a real host, its gateway on a free loopback port, a fake phone ----------

const freePort = (): Promise<number> => new Promise((ok, fail) => {
  const s = createServer();
  s.once('error', fail);
  s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); });
});

interface Reply { status: number; headers: Record<string, string | string[] | undefined>; body: string }
function http(port: number, method: string, path: string, headers: Record<string, string> = {}, body?: string): Promise<Reply> {
  return new Promise((ok, fail) => {
    const r = request({ host: '127.0.0.1', port, method, path, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => { text += c; });
      res.on('end', () => ok({ status: res.statusCode ?? 0, headers: res.headers, body: text }));
    });
    r.on('error', fail);
    if (body !== undefined) r.write(body);
    r.end();
  });
}

describe('phone gateway end to end', () => {
  let dataDir: string;
  let phoneDir: string;
  let host: RunningHost | null = null;
  let desk: RpcClient | null = null;
  const phones: WebSocket[] = [];
  const tailscale = async (port: number): Promise<PhoneTailscale> => ({ installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(port) });

  beforeEach(async () => {
    dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-phone-e2e-')));
    phoneDir = join(dataDir, 'phone-dist');
    mkdirSync(join(phoneDir, 'assets'), { recursive: true });
    writeFileSync(join(phoneDir, 'index.html'), '<!doctype html><title>phone app</title><div id="root"></div>');
    writeFileSync(join(phoneDir, 'assets', 'app.js'), 'console.log("app")');
    process.env[ENV_PHONE_LOOPBACK_PAIRING] = '1';
    host = await startHost({
      dataDir, eagerResume: 0, log: () => undefined, phoneDir, phoneTailscale: tailscale,
      drivers: { claude: (sessionId) => new FakeDriver(sessionId, { autoReply: true }) },
    });
    desk = createRpcClient(new WebSocket(host.url));
    await desk.ready;
  });
  afterEach(async () => {
    delete process.env[ENV_PHONE_LOOPBACK_PAIRING];
    for (const w of phones.splice(0)) { try { w.terminate(); } catch { /* never opened */ } }
    desk?.close();
    await host?.close();
    host = null;
    rmSync(dataDir, { recursive: true, force: true });
  });

  async function enable(): Promise<number> {
    const port = await freePort();
    const s = await desk!.call('phone.configure', { enabled: true, port });
    expect(s).toMatchObject({ enabled: true, lan: false, listening: 'loopback', port, lanUrls: [] });
    return port;
  }

  async function pair(port: number): Promise<string> {
    const p = await desk!.call('phone.startPairing', { via: 'tailscale' });
    expect(p.url).toBe(`http://127.0.0.1:${port}/pair`);
    expect(p.qr.length).toBeGreaterThan(20);
    const r = await http(port, 'POST', '/api/pair', { origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' }, JSON.stringify({ code: p.code, name: 'Test phone' }));
    expect(r.status).toBe(200);
    const cookie = String(r.headers['set-cookie']);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    return cookie.split(';')[0]!;
  }

  function phone(port: number, cookie: string | null, origin = `http://127.0.0.1:${port}`): WebSocket {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { origin, ...(cookie ? { cookie } : {}) } });
    phones.push(ws);
    ws.on('error', () => undefined);
    return ws;
  }

  it('is off by default: no listener, nothing to pair', async () => {
    const s = await desk!.call('phone.status', {});
    expect(s).toMatchObject({ enabled: false, listening: 'off', port: PHONE_REMOTE.defaultPort, devices: [] });
    await expect(desk!.call('phone.startPairing', { via: 'tailscale' })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
  });

  it('shows only the pairing page and refuses everything else until a phone is paired', async () => {
    const port = await enable();
    const root = await http(port, 'GET', '/');
    expect(root.status).toBe(401);
    expect(root.body).toContain(PHONE_REMOTE.pairPage.title);
    expect(root.body).not.toContain('phone app');
    expect(root.headers['content-security-policy']).toMatch(/script-src 'nonce-/);
    writeFileSync(join(phoneDir, 'manifest.webmanifest'), '{"name":"x"}');
    expect((await http(port, 'GET', '/manifest.webmanifest')).status).toBe(200);
    const asset = await http(port, 'GET', '/assets/app.js');
    expect(asset.status).toBe(401);
    expect(asset.body).not.toContain('console.log');
    const ws = phone(port, null);
    const code = await new Promise<number>((ok) => { ws.on('unexpected-response', (_q, res) => ok(res.statusCode ?? 0)); ws.on('open', () => ok(101)); });
    expect(code).toBe(401);
    // Home Wi-Fi is off: no LAN address to pair through.
    await expect(desk!.call('phone.startPairing', { via: 'lan' })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
  });

  it('pairs once with the code, refuses a cross-site or reused code, and counts the phone', async () => {
    const port = await enable();
    const p = await desk!.call('phone.startPairing', { via: 'tailscale' });
    const body = JSON.stringify({ code: p.code, name: 'x' });
    expect((await http(port, 'POST', '/api/pair', { 'content-type': 'application/json' }, body)).status).toBe(403);
    expect((await http(port, 'POST', '/api/pair', { origin: 'https://evil.example', 'content-type': 'application/json' }, body)).status).toBe(403);
    expect((await http(port, 'POST', '/api/pair', { origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' }, JSON.stringify({ code: 'WRONG234' }))).status).toBe(403);
    const changed: number[] = [];
    desk!.on('phone.changed', (s) => changed.push(s.devices.length));
    const ok = await http(port, 'POST', '/api/pair', { origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' }, body);
    expect(ok.status).toBe(200);
    expect((await http(port, 'POST', '/api/pair', { origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' }, body)).status).toBe(403);
    await waitFor(() => changed.includes(1));
    const s = await desk!.call('phone.status', {});
    expect(s.devices).toHaveLength(1);
    expect(s.devices[0]).toMatchObject({ name: 'x', lastVia: 'tailscale' });
  });

  it('serves the app to a paired phone and never a file outside it', async () => {
    const port = await enable();
    const cookie = await pair(port);
    const index = await http(port, 'GET', '/', { cookie });
    expect(index.status).toBe(200);
    expect(index.body).toContain('phone app');
    expect(index.headers['content-security-policy']).toMatch(/default-src 'self'/);
    expect((await http(port, 'GET', '/assets/app.js', { cookie })).body).toContain('console.log');
    const escape = await http(port, 'GET', '/%2e%2e/%2e%2e/%2e%2e/%2e%2e/etc/hosts', { cookie });
    expect(escape.body).toContain('phone app');
    expect((await http(port, 'GET', '/pair', { cookie })).status).toBe(302);
  });

  it('passes the allow-list through, refuses the rest, forwards chat events, and stops at once when removed', async () => {
    const port = await enable();
    const cookie = await pair(port);
    // A socket from another site's page is refused even with the cookie.
    const cross = phone(port, cookie, 'https://evil.example');
    expect(await new Promise<number>((ok) => { cross.on('unexpected-response', (_q, res) => ok(res.statusCode ?? 0)); cross.on('open', () => ok(101)); })).toBe(403);

    const ws = phone(port, cookie);
    const c = createRpcClient(ws);
    await c.ready;
    expect((await c.call('host.ping', {})).pong).toBe(true);
    await expect(c.call('settings.get', {})).rejects.toMatchObject({ code: RpcErrorCode.Forbidden });
    await expect(c.call('phone.status', {})).rejects.toMatchObject({ code: RpcErrorCode.Forbidden });
    const project = await c.call('project.createSandbox', {});
    expect(project).toMatchObject({ kind: 'sandbox', quick: false });
    await expect(c.call('session.create', { projectId: project.id, kind: 'claude', permissionMode: 'bypass' })).rejects.toMatchObject({ code: RpcErrorCode.Forbidden });
    const events: string[] = [];
    c.on('session.event', (e) => events.push(e.event.type));
    const session = await c.call('session.create', { projectId: project.id, kind: 'claude' });
    expect(session.permissionMode).toBe('ask');
    await c.call('session.send', { id: session.id, input: { text: 'hello from the phone' } });
    await waitFor(() => events.includes('message'));
    const { messages } = await c.call('session.messages', { id: session.id });
    expect(messages.some((m) => m.role === 'user')).toBe(true);
    expect((await desk!.call('phone.status', {})).devices[0]?.connected).toBe(1);

    const deviceId = (await desk!.call('phone.status', {})).devices[0]!.id;
    const closed = new Promise<void>((ok) => ws.on('close', () => ok()));
    await desk!.call('phone.revoke', { deviceId });
    await closed;
    const again = phone(port, cookie);
    expect(await new Promise<number>((ok) => { again.on('unexpected-response', (_q, res) => ok(res.statusCode ?? 0)); again.on('open', () => ok(101)); })).toBe(401);
    expect((await http(port, 'GET', '/', { cookie })).status).toBe(401);
  });

  it('slows down a phone that floods the host', async () => {
    const port = await enable();
    const cookie = await pair(port);
    const ws = phone(port, cookie);
    const c = createRpcClient(ws);
    await c.ready;
    const results = await Promise.allSettled(Array.from({ length: PHONE_REMOTE.limits.burst + 10 }, () => c.call('host.ping', {})));
    expect(results.filter((r) => r.status === 'rejected').length).toBeGreaterThan(0);
  });

  it('turning it off closes the listener', async () => {
    const port = await enable();
    const off = await desk!.call('phone.configure', { enabled: false });
    expect(off.listening).toBe('off');
    await expect(http(port, 'GET', '/')).rejects.toThrow();
  });
});
