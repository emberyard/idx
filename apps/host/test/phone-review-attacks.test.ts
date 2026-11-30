import { mkdtempSync, rmSync } from 'node:fs';
import { connect, Server, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { openDatabase } from '../src/db/database.js';
import { startGateway } from '../src/phone/gateway.js';
import { PairingCodes } from '../src/phone/pairing.js';
import { PhoneStore } from '../src/phone/phone-store.js';

// IDX-1364: the independent review's attack tests (23 Nov), adopted. Loopback only: the "LAN" caller is faked by overriding remoteAddress on the server side.
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const db = () => { const d = mkdtempSync(join(tmpdir(), 'idx-1364-rev-')); dirs.push(d); return openDatabase(join(d, 'db.sqlite')); };

// ---- Nightly main listener with plain refused: sweep every plain route from a faked LAN address ----
async function nightlyGateway() {
  const d = db();
  const store = new PhoneStore(d, 47624, null);
  const pairing = new PairingCodes(Date.now);
  const gw = await startGateway('127.0.0.1', 0, {
    store, pairing, staticDir: null, now: Date.now, log: () => undefined, onChange: () => undefined,
    upstreamUrl: () => 'ws://127.0.0.1:1',
    guard: async (_m, params) => ({ ok: true, params }),
    allowedHosts: (p) => new Set([`127.0.0.1:${p}`, `192.168.1.10:${p}`, `studio.local:${p}`]),
    plainHome: () => false,
    nightly: { dir: mkdtempSync(join(tmpdir(), 'idx-1364-rev-n-')), privateKey: () => null, findByKey: () => null, log: () => undefined },
  });
  return { gw, store, pairing };
}

function raw(port: number, req: string): Promise<string> {
  return new Promise((ok) => {
    const s: Socket = connect(port, '127.0.0.1');
    let buf = '';
    s.on('data', (b) => { buf += b.toString(); });
    s.on('close', () => ok(buf.split('\r\n')[0] ?? ''));
    s.on('error', () => ok(buf.split('\r\n')[0] ?? 'ERR'));
    s.write(req);
    setTimeout(() => s.destroy(), 1500);
  });
}

describe('D nightly 403 sweep (caller faked as 192.168.1.66)', () => {
  it('only /api/info, /v1/link and /nightly/phone/* answer', async () => {
    const { gw, store } = await nightlyGateway();
    const emit = Server.prototype.emit;
    Server.prototype.emit = function (this: Server, ev: string, ...args: unknown[]) {
      if (ev === 'connection' && (this.address() as { port?: number } | null)?.port === gw.port) Object.defineProperty(args[0] as object, 'remoteAddress', { value: '192.168.1.66' });
      return (emit as (this: Server, e: string, ...a: unknown[]) => boolean).call(this, ev, ...args);
    } as typeof emit;
    try {
      const H = `Host: 192.168.1.10:${gw.port}\r\n`;
      const up = `Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n`;
      const cases: Array<[string, string]> = [
        ['GET /', `GET / HTTP/1.1\r\n${H}\r\n`],
        ['GET /pair', `GET /pair HTTP/1.1\r\n${H}\r\n`],
        ['GET /pair/', `GET /pair/ HTTP/1.1\r\n${H}\r\n`],
        ['GET /PAIR', `GET /PAIR HTTP/1.1\r\n${H}\r\n`],
        ['GET /%70air', `GET /%70air HTTP/1.1\r\n${H}\r\n`],
        ['GET //pair', `GET //pair HTTP/1.1\r\n${H}\r\n`],
        ['GET /nightly/phone/../../pair', `GET /nightly/phone/../../pair HTTP/1.1\r\n${H}\r\n`],
        ['GET /nightly/phone/%2e%2e/%2e%2e/pair', `GET /nightly/phone/%2e%2e/%2e%2e/pair HTTP/1.1\r\n${H}\r\n`],
        ['GET /nightly/phone/..%2f..%2fpair', `GET /nightly/phone/..%2f..%2fpair HTTP/1.1\r\n${H}\r\n`],
        ['GET absolute http://x/pair', `GET http://evil.example/pair HTTP/1.1\r\n${H}\r\n`],
        ['GET /manifest.webmanifest', `GET /manifest.webmanifest HTTP/1.1\r\n${H}\r\n`],
        ['GET /index.html', `GET /index.html HTTP/1.1\r\n${H}\r\n`],
        ['HEAD /', `HEAD / HTTP/1.1\r\n${H}\r\n`],
        ['OPTIONS /pair', `OPTIONS /pair HTTP/1.1\r\n${H}\r\n`],
        ['POST /api/pair', `POST /api/pair HTTP/1.1\r\n${H}Content-Type: application/json\r\nContent-Length: 2\r\n\r\n{}`],
        ['POST /API/PAIR', `POST /API/PAIR HTTP/1.1\r\n${H}Content-Length: 2\r\n\r\n{}`],
        ['POST /api/pair/', `POST /api/pair/ HTTP/1.1\r\n${H}Content-Length: 2\r\n\r\n{}`],
        ['GET /api/info', `GET /api/info HTTP/1.1\r\n${H}\r\n`],
        ['GET /api/info/', `GET /api/info/ HTTP/1.1\r\n${H}\r\n`],
        ['GET /desktop', `GET /desktop HTTP/1.1\r\n${H}\r\n`],
        ['GET /nightly/phone/manifest (no key)', `GET /nightly/phone/manifest HTTP/1.1\r\n${H}\r\n`],
        ['GET /nightly/phone/assets/../../etc/passwd (no key)', `GET /nightly/phone/assets/..%2f..%2f..%2fetc%2fpasswd HTTP/1.1\r\n${H}\r\n`],
        ['UPGRADE /ws', `GET /ws HTTP/1.1\r\n${H}${up}\r\n`],
        ['UPGRADE /WS', `GET /WS HTTP/1.1\r\n${H}${up}\r\n`],
        ['UPGRADE /ws/', `GET /ws/ HTTP/1.1\r\n${H}${up}\r\n`],
        ['UPGRADE /v1/find on main', `GET /v1/find HTTP/1.1\r\n${H}${up}\r\n`],
        ['UPGRADE /pair', `GET /pair HTTP/1.1\r\n${H}${up}\r\n`],
        ['bad Host', `GET /pair HTTP/1.1\r\nHost: evil.example\r\n\r\n`],
      ];
      const res: Record<string, string> = {};
      for (const [name, r] of cases) res[name] = await raw(gw.port, r);
      const info = await raw(gw.port, `GET /api/info HTTP/1.1\r\n${H}Connection: close\r\n\r\n`);
      void info;
      // full body of /api/info
      const body = await new Promise<string>((ok) => {
        const s = connect(gw.port, '127.0.0.1'); let b = '';
        s.on('data', (x) => { b += x.toString(); }); s.on('close', () => ok(b)); s.write(`GET /api/info HTTP/1.1\r\n${H}Connection: close\r\n\r\n`);
      });
      const leaks = Object.entries(res).filter(([k, v]) => /^HTTP\/1\.1 (200|101|302)/.test(v) && k !== 'GET /api/info' && !k.includes('/nightly/phone'));
      expect(leaks).toEqual([]);
      // Review D-9: an unpaired caller on the Wi-Fi gets only what an older iPhone app needs to pair inside the seal: no find id (the
      // advert's tracking id), no minimum phone version, and of the feature list only the one id that app checks (IDX-1365: the
      // 23 Nov Nightly sends nothing without `link.v1`).
      const infoBody = JSON.parse(body.slice(body.indexOf('\r\n\r\n') + 4)) as Record<string, unknown>;
      expect(Object.keys(infoBody).sort()).toEqual(['app', 'features', 'hostVersion', 'link', 'pairing', 'protocol']);
      expect(infoBody.features).toEqual(['link.v1']);
      expect(JSON.stringify(infoBody)).not.toContain(store.findId());
    } finally {
      Server.prototype.emit = emit;
      await gw.close();
    }
  }, 60_000);
});

describe('D-5 nightly: a caller from a 100.x address that arrived on a non-Tailscale local address (a forged source on the Wi-Fi)', () => {
  it('is refused the plain path: 403 on /pair and /api/pair', async () => {
    const { gw, pairing } = await nightlyGateway();
    const emit = Server.prototype.emit;
    Server.prototype.emit = function (this: Server, ev: string, ...args: unknown[]) {
      if (ev === 'connection' && (this.address() as { port?: number } | null)?.port === gw.port) Object.defineProperty(args[0] as object, 'remoteAddress', { value: '100.101.102.103' });
      return (emit as (this: Server, e: string, ...a: unknown[]) => boolean).call(this, ev, ...args);
    } as typeof emit;
    try {
      const H = `Host: 192.168.1.10:${gw.port}\r\n`;
      const { code } = pairing.issue();
      const body = JSON.stringify({ code, client: PHONE_REMOTE.native.pairClient, name: 'x' });
      const res = {
        pairPage: await raw(gw.port, `GET /pair HTTP/1.1\r\n${H}\r\n`),
        apiPairWithCode: await raw(gw.port, `POST /api/pair HTTP/1.1\r\n${H}Content-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n${body}`),
      };
      expect(res.pairPage).toMatch(/^HTTP\/1\.1 403/);
      expect(res.apiPairWithCode).toMatch(/^HTTP\/1\.1 403/);
    } finally { Server.prototype.emit = emit; await gw.close(); }
  }, 30_000);
});

describe('review D-10: idle sockets on the phone listeners', () => {
  it('400 idle sockets: at most the cap stay open, and every idle one is closed within the idle limit', async () => {
    const { gw } = await nightlyGateway();
    const socks: Socket[] = [];
    try {
      for (let i = 0; i < 400; i += 1) { const s = connect(gw.port, '127.0.0.1'); s.on('error', () => undefined); s.write('GET / HTTP/1.1\r\n'); socks.push(s); }
      await new Promise((r) => setTimeout(r, 1500));
      const open = () => socks.filter((s) => !s.destroyed && s.readyState === 'open').length;
      expect(open()).toBeLessThanOrEqual(PHONE_REMOTE.limits.maxSockets);
      await new Promise((r) => setTimeout(r, PHONE_REMOTE.limits.idleUnauthMs + 1500));
      expect(open()).toBe(0);
    } finally {
      for (const s of socks) s.destroy();
      await gw.close();
    }
  }, 30_000);

  it('one address on the Wi-Fi holds at most its share of sockets', async () => {
    const { gw } = await nightlyGateway();
    const emit = Server.prototype.emit;
    Server.prototype.emit = function (this: Server, ev: string, ...args: unknown[]) {
      if (ev === 'connection' && (this.address() as { port?: number } | null)?.port === gw.port) Object.defineProperty(args[0] as object, 'remoteAddress', { value: '192.168.1.66' });
      return (emit as (this: Server, e: string, ...a: unknown[]) => boolean).call(this, ev, ...args);
    } as typeof emit;
    const socks: Socket[] = [];
    try {
      for (let i = 0; i < 60; i += 1) { const s = connect(gw.port, '127.0.0.1'); s.on('error', () => undefined); s.write('GET / HTTP/1.1\r\n'); socks.push(s); }
      await new Promise((r) => setTimeout(r, 1000));
      expect(socks.filter((s) => !s.destroyed && s.readyState === 'open').length).toBeLessThanOrEqual(PHONE_REMOTE.limits.socketsPerAddress);
    } finally {
      Server.prototype.emit = emit;
      for (const s of socks) s.destroy();
      await gw.close();
    }
  }, 30_000);
});

describe('review D-9: the full probe answers only where it is needed (Serve, loopback, Tailscale, plain home Wi-Fi)', () => {
  it('a loopback caller gets /api/info', async () => {
    const { gw } = await nightlyGateway();
    try {
      const full = await new Promise<string>((ok) => {
        const sk = connect(gw.port, '127.0.0.1'); let b = '';
        sk.on('data', (x) => { b += x.toString(); }); sk.on('close', () => ok(b)); sk.write(`GET /api/info HTTP/1.1\r\nHost: 127.0.0.1:${gw.port}\r\nConnection: close\r\n\r\n`);
      });
      expect(full).toMatch(/^HTTP\/1\.1 200/);
      expect(Object.keys(JSON.parse(full.slice(full.indexOf('\r\n\r\n') + 4)) as object)).toEqual(expect.arrayContaining(['features', 'find']));
    } finally { await gw.close(); }
  }, 30_000);
});
