import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { Server, createServer } from 'node:net';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'vitest';
import { WebSocket } from 'ws';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_FIND } from '@idx/protocol/config-phone-find';
import { createRpcClient } from '@idx/protocol/rpc';
import { startHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';

/**
 * IDX-1365: the Mac side of `scripts/compat/shipped-phones.mjs` (skipped in the normal suite). A host from THIS tree with the defaults a
 * Mac gets (phone access on, encrypted, unencrypted home Wi-Fi off unless `IDX_COMPAT_PLAIN=on`, no Tailscale), on loopback and random
 * high ports, where every connection to its phone listeners is made to look like a caller on the Wi-Fi (192.168.1.66), so the "Wi-Fi
 * caller" branches (trimmed /api/info, plain path refused) run. It shows a QR, waits for a shipped iPhone app's own code (run by jest in a
 * checkout of the commit that app was built from) to pair and connect, and writes every request it saw and what it recorded.
 */
const OUT = process.env.IDX_COMPAT_OUT;
const ADDR = '127.0.0.1';
type Mutable = { lanHost: string; channelPorts: Record<string, number>; portFallback: { from: number; count: number } };
const R = PHONE_REMOTE as unknown as Mutable;

it.runIf(!!OUT)('shipped-phone compatibility: the Mac side', async () => {
  const out = OUT!;
  const channel = (process.env.IDX_COMPAT_CHANNEL ?? 'nightly') as 'stable' | 'nightly';
  const plain = process.env.IDX_COMPAT_PLAIN === 'on';
  // Ports the OS hands out as free right now (never a fixed range another test may be using; never 47624-47630).
  const free = (): Promise<number> => new Promise((ok, fail) => { const s = createServer(); s.once('error', fail); s.listen(0, ADDR, () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); }); });
  // IDX-1618: the sealed listener is the main port + `sealedPortOffset`, so a main port is only good when that one is free as well (on a
  // busy Mac, with other runs picking ports at the same moment, a bare free() pick lost this about one run in three).
  const bothFree = async (p: number): Promise<boolean> => { try { const s = createServer(); await new Promise<void>((ok, fail) => { s.once('error', fail); s.listen(p, ADDR, () => s.close(() => ok())); }); return true; } catch { return false; } };
  // Runs side by side each get their own band of 1000 ports (IDX_COMPAT_PORT_BAND), so two of them can never pick the same pair.
  const band = Number(process.env.IDX_COMPAT_PORT_BAND) || 0;
  const pick = async (): Promise<number> => { for (let i = 0; i < 200; i += 1) { const p = band ? band + Math.floor(Math.random() * 990) : await free(); if (await bothFree(p + PHONE_FIND.sealedPortOffset)) return p; } throw new Error('no free port pair'); };
  const main = await pick();
  R.lanHost = ADDR; R.channelPorts.stable = main; R.channelPorts.nightly = main; R.channelPorts.dev = main;
  R.portFallback = { from: await pick(), count: 1 };
  const log: string[] = [];
  const ports = new Set<number>();
  const stamp = (): string => new Date().toISOString().slice(11, 23);
  const emit = Server.prototype.emit;
  Server.prototype.emit = function (this: Server, ev: string, ...args: unknown[]) {
    const p = (this.address() as { port?: number } | null)?.port;
    if (p !== undefined && ports.has(p)) {
      if (ev === 'connection') Object.defineProperty(args[0] as object, 'remoteAddress', { value: '192.168.1.66' });
      if (ev === 'request') {
        const [req, res] = args as [IncomingMessage, ServerResponse];
        res.on('finish', () => log.push(`${stamp()} :${p} ${req.method} ${(req.url ?? '').replace(/s=[^&#]+/, 's=<secret>')} -> ${res.statusCode}`));
      }
      if (ev === 'upgrade') {
        const [req, sock] = args as [IncomingMessage, { write: (b: unknown) => boolean }];
        const w = sock.write.bind(sock);
        let first = true;
        sock.write = (b: unknown) => { if (first) { first = false; log.push(`${stamp()} :${p} UPGRADE ${req.url} -> ${String(b).split('\r\n')[0]}`); } return w(b); };
      }
    }
    return (emit as (this: Server, e: string, ...a: unknown[]) => boolean).call(this, ev, ...args);
  } as typeof emit;
  const dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-shipped-')));
  const phoneDir = join(dataDir, 'phone-dist'); mkdirSync(join(phoneDir, 'assets'), { recursive: true });
  writeFileSync(join(phoneDir, 'index.html'), '<!doctype html><title>phone</title>');
  const nightlyDir = join(dataDir, 'nightly-channel'); mkdirSync(nightlyDir, { recursive: true });
  const host = await startHost({
    dataDir, eagerResume: 0, log: () => undefined, phoneDir, insecureSecrets: true, phoneDefaultOn: true,
    phoneTailscale: async (port) => ({ installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(port) }),
    phoneLan: { addresses: () => [ADDR], localHostName: () => null },
    drivers: { claude: (id) => new FakeDriver(id, { autoReply: true }) },
    phoneChannel: { channel, ...(channel === 'nightly' ? { nightlyDir } : {}) },
    phoneFind: { advertiser: { start: () => undefined, stop: () => undefined }, macName: () => 'Studio Mac' },
  });
  const desk = createRpcClient(new WebSocket(host.url));
  try {
    await desk.ready;
    let st = await desk.call('phone.status', {});
    for (let i = 0; i < 100 && st.listening === 'off'; i += 1) { await new Promise((r) => setTimeout(r, 50)); st = await desk.call('phone.status', {}); }
    if (plain) st = await desk.call('phone.configure', { unencryptedHome: true });
    for (let i = 0; i < 100 && st.listening === 'off'; i += 1) { await new Promise((r) => setTimeout(r, 50)); st = await desk.call('phone.status', {}); }
    ports.add(st.port); if (st.sealedPort) ports.add(st.sealedPort);
    log.push(`mac: channel=${channel} listening=${st.listening} port=${st.port} sealedPort=${st.sealedPort ?? '-'} unencryptedHome=${st.unencryptedHome} tailscale=${st.tailscale.running}`);
    const project = await desk.call('project.createSandbox', { name: 'compat' });
    await desk.call('session.create', { projectId: project.id, kind: 'claude', title: 'chat' });
    const pairing = await desk.call('phone.startPairing', { via: 'lan' });
    log.push(`mac QR: ${pairing.scan!.replace(/s=[^&#]+/, 's=<secret>').replace(/#.*/, '#<code>')}`);
    writeFileSync(join(out, 'qr.txt'), pairing.scan!);
    const t0 = Date.now();
    while (!existsSync(join(out, 'client.json')) && Date.now() - t0 < 120_000) await new Promise((r) => setTimeout(r, 100));
    st = await desk.call('phone.status', {});
    const devices = st.devices.map((d) => ({ name: d.name, pending: d.pending === true, sealed: d.sealed === true, seenThisRun: d.seenThisRun === true, cannotConnect: d.cannotConnect ?? null }));
    log.push(`mac after: devices=${JSON.stringify(devices)} refusal=${st.pairRefusal?.reason ?? 'none'}`);
    writeFileSync(join(out, 'mac.json'), JSON.stringify({ log, devices, refusal: st.pairRefusal?.reason ?? null, codeEnded: st.pairCodeEndedAt !== undefined }, null, 2));
  } finally {
    desk.close();
    await host.close();
    Server.prototype.emit = emit;
    rmSync(dataDir, { recursive: true, force: true });
  }
}, 180_000);
