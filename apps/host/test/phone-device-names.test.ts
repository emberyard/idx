import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { phoneDeviceLabel } from '@idx/protocol/config-phone-native';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';

/** IDX-1373: a paired phone says what it is (at pairing and on every connect); the Mac keeps it cleaned and shows it. */
const freePort = (): Promise<number> => new Promise((ok, fail) => {
  const s = createServer();
  s.once('error', fail);
  s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); });
});

describe('IDX-1373 paired phones say which device they are', { timeout: 60_000 }, () => {
  let dataDir = '';
  let host: RunningHost | null = null;
  const clients: RpcClient[] = [];
  afterEach(async () => {
    for (const c of clients.splice(0)) c.close();
    await host?.close();
    host = null;
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });

  it('stores the cleaned device info from pairing, shows "older pairing" without it, and a connect fills it in', async () => {
    dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-device-names-')));
    const phoneDir = join(dataDir, 'phone-dist');
    mkdirSync(join(phoneDir, 'assets'), { recursive: true });
    writeFileSync(join(phoneDir, 'index.html'), '<!doctype html><title>phone</title>');
    host = await startHost({
      dataDir, eagerResume: 0, log: () => undefined, phoneDir,
      phoneTailscale: async (port) => ({ installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(port) }),
      phoneLan: { addresses: () => ['127.0.0.1'], localHostName: () => null },
      drivers: { claude: (id) => new FakeDriver(id, { autoReply: true }) },
      insecureSecrets: true,
    });
    const desk = createRpcClient(new WebSocket(host.url));
    clients.push(desk);
    await desk.ready;
    const port = await freePort();
    await desk.call('phone.configure', { enabled: true, lan: true, port });
    const origin = `http://127.0.0.1:${port}`;
    const pairWith = async (extra: Record<string, unknown>) => {
      const p = await desk.call('phone.startPairing', { via: 'lan' });
      const r = await fetch(`${origin}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: p.code, name: 'iPhone', client: 'native', appVersion: '0.1.60', ...extra }) });
      expect(r.status).toBe(200);
      return (await r.json()) as { token: string; deviceId: string };
    };
    const named = await pairWith({ device: { kind: 'iPhone', model: 'iPhone 18 Pro Max', name: 'Rahul‮’s iPhone\n', os: '26.1', channel: 'nightly', build: '2611231459', js: 'x'.repeat(80), junk: 'dropped' } });
    const older = await pairWith({});
    const devs = async () => (await desk.call('phone.status', {})).devices;
    const a = (await devs()).find((d) => d.id === named.deviceId)!;
    expect(a.device).toEqual({ kind: 'iPhone', model: 'iPhone 18 Pro Max', name: 'Rahul’s iPhone', os: '26.1', channel: 'nightly', build: '2611231459', js: 'x'.repeat(40) });
    expect(phoneDeviceLabel(a.device)).toBe('iPhone 18 Pro Max · Rahul’s iPhone · Nightly build 2611231459');
    const b = (await devs()).find((d) => d.id === older.deviceId)!;
    expect(b.device).toBeUndefined();
    expect(phoneDeviceLabel(b.device)).toBe('iPhone (older pairing)');

    // The older pairing's app connects and says what it is in its hello: from then on it is named.
    const phone = createRpcClient(new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { authorization: `Bearer ${older.token}` } }));
    clients.push(phone);
    await phone.ready;
    await phone.call('host.hello', { client: 'native', appVersion: '0.1.60', protocol: { ...PHONE_COMPAT.protocol }, features: [], device: { kind: 'iPhone', os: '26.1', channel: 'stable', build: '2611202001' } } as never);
    const c = (await devs()).find((d) => d.id === older.deviceId)!;
    expect(phoneDeviceLabel(c.device)).toBe('iPhone · IDX app build 2611202001');
  });
});
