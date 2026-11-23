import { createSign, generateKeyPairSync, randomBytes as nodeRandom } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { PHONE_REMOTE, isTailscaleIPv4 } from '@idx/protocol/config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { FIND_PAIRING_SHIPPED, PHONE_FIND, findPairingOn } from '@idx/protocol/config-phone-find';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { b64urlEncode, findHelloMessage, findIdent, readFindRefusal, startFindHost, startFindPhone } from '@idx/phone-relay';
import { findPair } from '@idx/phone-relay/find';
import type { DeviceSecurity } from '@idx/phone-relay/link';
import { startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';
import type { Advert } from '../src/phone/advertise.js';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';

/**
 * IDX-1356 review round 4 (PR #1311), as regression tests. The review's proof tests (evidence/r4-1356.test.ts) showed each attack
 * WORKING; here the same attacks run against the real host on this Mac's home address and each must FAIL. Attacker code uses the
 * exported primitives (startFindPhone / startFindHost) so nothing of the host is mocked.
 */
function lanAddress(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal && !isTailscaleIPv4(a.address)) return a.address;
  }
  return '127.0.0.1';
}
const ADDR = lanAddress();
const TYPE = '_idx-test._tcp';
const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
const dec = (m: Uint8Array) => JSON.parse(new TextDecoder().decode(m)) as Record<string, unknown>;
const freePort = (): Promise<number> => new Promise((ok, fail) => {
  const s = createServer();
  s.once('error', fail);
  s.listen(0, '0.0.0.0', () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); });
});
function security(): DeviceSecurity & { pub: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pub = Buffer.from(publicKey.export({ format: 'der', type: 'spki' }).subarray(-65)).toString('base64');
  return { pub, secureEnclave: false, random: (n) => new Uint8Array(nodeRandom(n)), publicKey: async () => pub, sign: async (m) => new Uint8Array(createSign('SHA256').update(m).sign(privateKey)) };
}
async function until<T>(label: string, pred: () => Promise<T | null | undefined | false>, ms = 6000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = await pred();
    if (v) return v;
    if (Date.now() - start > ms) throw new Error(label);
    await new Promise((r) => setTimeout(r, 20));
  }
}

type Exchange = { status: number; refused?: string | null; code?: string; ws?: WebSocket; session?: ReturnType<typeof startFindPhone>['session']; msgs: Record<string, unknown>[] };

/**
 * One attacker exchange with the Mac's /v1/find: COMMIT, then either the Mac's half (KEYS: a number exists) or a refusal before it.
 * `keep` decides whether to go on (reveal + hello) or to drop the socket silently. `hello` is sent as given (signed or not).
 */
function attackerExchange(url: string, keep: (code: string) => boolean, who: { name: string; key: string }, hello?: (s: NonNullable<Exchange['session']>) => Promise<Record<string, unknown>>): Promise<Exchange> {
  const msgs: Record<string, unknown>[] = [];
  return new Promise((ok) => {
    const ws = new WebSocket(url);
    const a = startFindPhone({ scope: TYPE, ident: findIdent(who.key, who.name) });
    ws.on('unexpected-response', (_q, res) => { ok({ status: res.statusCode ?? 0, msgs }); ws.terminate(); });
    ws.on('error', () => ok({ status: 0, msgs }));
    ws.on('open', () => ws.send(a.commit));
    ws.once('message', (d) => {
      const frame = new Uint8Array(d as Buffer);
      const refused = readFindRefusal(frame);
      if (refused) { ws.terminate(); return ok({ status: 101, refused, msgs }); }
      const out = a.session.receive(frame);
      const code = a.session.code()!;
      if (!keep(code)) { ws.terminate(); return ok({ status: 101, code, msgs }); }
      for (const r of out.reply) ws.send(r);
      ws.on('message', (m) => { try { for (const x of a.session.receive(new Uint8Array(m as Buffer)).messages) msgs.push(dec(x)); } catch { /* closed */ } });
      if (hello) void hello(a.session).then((h) => ws.send(a.session.send(enc(h))));
      ok({ status: 101, code, ws, session: a.session, msgs });
    });
  });
}

/** A hello signed by `key` over this exchange (what the app sends). */
const signed = (name: string, key: DeviceSecurity & { pub: string }) => async (s: NonNullable<Exchange['session']>) =>
  ({ t: 'hello', name, stepUpKey: key.pub, sig: b64urlEncode(await key.sign(findHelloMessage(s.transcriptHash()!))) });


/** Review round 6 (#1311). PASSING = the behaviour in the test name is what head 3b13f4c03 does. */
/**
 * IDX-1356 review round 6 (#1311), Mac side, in the SHIPPED build (FIND_PAIRING_SHIPPED false, never overridden in this file): the
 * review's evidence/r6-1356.test.ts with the fake-Mac proof flipped. Pairing a new phone by finding is unreachable: every find message
 * is answered "pair by QR" before any key work, whatever the stored switch says; the app's own findPair opens nothing.
 */
describe('R6 shipped build: find pairing unreachable', { timeout: 120_000 }, () => {
  it('the shipped constant is off', () => {
    expect(FIND_PAIRING_SHIPPED).toBe(false);
    expect(findPairingOn()).toBe(false);
  });

  let dataDir: string;
  let host: RunningHost | null = null;
  const clients: RpcClient[] = [];
  const ads: Advert[] = [];
  afterEach(async () => {
    for (const c of clients.splice(0)) c.close();
    await host?.close();
    host = null;
    ads.length = 0;
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });
  // NOTE: no findPair in configure at all: the settings file never had the key (upgrade case).
  async function boot(opts: { roomy?: boolean; findPair?: boolean } = {}) {
    dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-r6review-')));
    const phoneDir = join(dataDir, 'phone-dist');
    mkdirSync(join(phoneDir, 'assets'), { recursive: true });
    writeFileSync(join(phoneDir, 'index.html'), '<!doctype html><title>phone</title>');
    host = await startHost({
      dataDir, eagerResume: 0, log: () => undefined, phoneDir,
      phoneTailscale: async (port) => ({ installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(port) }),
      phoneLan: { addresses: () => [ADDR], localHostName: () => null },
      drivers: { claude: (id) => new FakeDriver(id, { autoReply: true }) },
      insecureSecrets: true,
      phoneFind: {
        advertiser: { start: (ad) => { ads.push(ad); }, stop: () => undefined }, macName: () => 'Studio Mac', type: TYPE,
        ...(opts.roomy ? { exchanges: { perMinute: 1000, per10Min: 1000, perAddress: 1000 } } : {}),
      },
    });
    const desk = createRpcClient(new WebSocket(host.url));
    clients.push(desk);
    await desk.ready;
    await desk.call('time.presence', { idleMs: 0, locked: false, asleep: false, appFocused: false });
    // R6-3: a port picked by freePort() can be taken by another test file before the host binds it (parallel runs). The host then
    // reports EADDRINUSE and never advertises, so the boot checks what configure says and picks another port instead of waiting.
    let port = 0;
    for (let attempt = 0; ; attempt += 1) {
      port = await freePort();
      const st = await desk.call('phone.configure', { enabled: true, lan: true, port, ...(opts.findPair === undefined ? {} : { findPair: opts.findPair }) });
      if (!st.error && st.listening !== 'off') break;
      if (attempt >= 4) throw new Error(`phone access could not listen: ${st.error ?? st.listening}`);
    }
    return { desk, port };
  }
  const advert = () => until('advert', async () => ads.at(-1), 15_000);
  /** Everything under the data dir except logs, as name -> sha256 (stored state growth). */
  const snapshot = (): Record<string, string> => {
    const out: Record<string, string> = {};
    const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (n === 'logs' || n === 'phone-dist') continue; const s = statSync(p); if (s.isDirectory()) walk(p); else out[p.slice(dataDir.length)] = createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 12); } };
    walk(dataDir);
    return out;
  };
  /** Send raw frames on /v1/find and collect what comes back until close (max 1.5 s). */
  const raw = (url: string, frames: (Uint8Array | string)[], burst = true) => new Promise<{ replies: string[]; closed: boolean }>((ok) => {
    const replies: string[] = [];
    const ws = new WebSocket(url);
    const t = setTimeout(() => { ws.terminate(); ok({ replies, closed: false }); }, 1500);
    ws.on('unexpected-response', (_q, res) => { clearTimeout(t); ok({ replies: [`http ${res.statusCode}`], closed: true }); });
    ws.on('open', () => { if (burst) for (const f of frames) ws.send(f); else ws.send(frames[0]!); });
    ws.on('message', (d) => { const f = new Uint8Array(d as Buffer); replies.push(readFindRefusal(f) ?? `frame${f.length}`); });
    ws.on('close', () => { clearTimeout(t); ok({ replies, closed: true }); });
    ws.on('error', () => undefined);
  });

  it.each([['never set (upgrade case)', undefined], ['stored on', true]] as [string, boolean | undefined][])('R6-1/R6-4 switch %s: every find message form gets "qr" or a silent close: no number, no prompt, no state growth, advert has no pair=1', async (_n, stored) => {
    const { desk } = await boot(stored === undefined ? {} : { findPair: stored });
    const ad = await advert();
    expect(ad.txt.some((t) => t.startsWith(`${PHONE_FIND.txt.pair}=`))).toBe(false);
    const st0 = await desk.call('phone.status', {});
    expect(st0.findPair).toBe(stored === true);
    expect(st0.findOn).toBe(true);
    const url = `ws://127.0.0.1:${ad.port}${PHONE_FIND.path}`;
    await new Promise((x) => setTimeout(x, 300));
    const before = snapshot();
    const k = security();
    const p = startFindPhone({ scope: TYPE, ident: findIdent(k.pub, 'iPhone') });
    const forms: Record<string, (Uint8Array | string)[]> = {
      commit: [p.commit],
      'commit+commit': [p.commit, p.commit],
      'commit+reveal-shaped+hello-shaped': [p.commit, new Uint8Array(40).fill(3), enc({ t: 'hello', name: 'x' })],
      junk1: [Uint8Array.of(7)],
      empty: [new Uint8Array(0)],
      big: [new Uint8Array(60_000).fill(1)],
      text: ['{"t":"hello"}'],
      'commit-truncated': [p.commit.subarray(0, p.commit.length - 1)],
      'commit-extended': [Uint8Array.from([...p.commit, 0])],
    };
    const res: Record<string, string> = {};
    for (const [n, f] of Object.entries(forms)) { const r = await raw(url, f); res[n] = `${r.replies.join('|') || '-'}${r.closed ? '' : ' (open)'}`; }
    // eslint-disable-next-line no-console
    console.log(`R6-off-forms ${JSON.stringify(res)}`);
    for (const v of Object.values(res)) expect(v === 'qr' || v === '-').toBe(true);
    // A real exchange (the app's own findPair) and an attacker who goes on after "qr".
    const r = await findPair({ origin: `http://${ADDR}:${ad.port}`, scope: TYPE, name: 'iPhone', appVersion: '0.1.93', sec: security(), onCode: () => { throw new Error('a number was shown'); } });
    expect(r).toEqual({ ok: false, error: 'qr' });
    const st = await desk.call('phone.status', {});
    expect(st.findRequest).toBeUndefined();
    expect(st.devices.length).toBe(0);
    expect(snapshot()).toEqual(before);
    // An attacker who builds a whole exchange by hand gets no Mac-side number either.
    const x = await attackerExchange(url, () => true, { name: 'iPhone', key: k.pub });
    expect(x.code).toBeUndefined();
    expect(x.refused).toBe('qr');
    expect(ads.some((a) => a.txt.includes(`${PHONE_FIND.txt.pair}=1`))).toBe(false);
  });

  it('R6-flip: nothing without the desktop token turns the switch on (no token, wrong token, phone ports, any Origin)', async () => {
    const { desk, port } = await boot();
    const ad = await advert();
    const base = new URL(host!.url);
    const tries: Record<string, string> = {};
    const attempt = (url: string, headers: Record<string, string> = {}) => new Promise<string>((ok) => {
      const ws = new WebSocket(url, { headers });
      const t = setTimeout(() => { ws.terminate(); ok('timeout'); }, 2000);
      ws.on('unexpected-response', (_q, res) => { clearTimeout(t); ok(`http ${res.statusCode}`); });
      ws.on('error', () => { clearTimeout(t); ok('error'); });
      ws.on('open', () => {
        ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'phone.configure', params: { findPair: true } }));
        ws.on('message', (m) => { clearTimeout(t); ok(`msg ${String(m).slice(0, 80)}`); ws.terminate(); });
        ws.on('close', () => { clearTimeout(t); ok('closed'); });
      });
    });
    tries.noToken = await attempt(`ws://${base.host}/`);
    tries.wrongToken = await attempt(`ws://${base.host}/?token=nope`);
    tries.evilOriginNoToken = await attempt(`ws://${base.host}/`, { Origin: 'http://evil.example' });
    tries.phonePortWs = await attempt(`ws://127.0.0.1:${port}/ws`, { Origin: 'http://evil.example' });
    tries.phonePortDesktop = await attempt(`ws://127.0.0.1:${port}/desktop`);
    tries.sealedPort = await attempt(`ws://127.0.0.1:${ad.port}/ws`);
    // eslint-disable-next-line no-console
    console.log(`R6-flip ${JSON.stringify(tries)}`);
    expect((await desk.call('phone.status', {})).findPair).toBe(false);
    expect(ads.some((a) => a.txt.includes(`${PHONE_FIND.txt.pair}=1`))).toBe(false);
  });

  it('R6-1: a fake Mac answering find pairing gets nothing: the app\'s own findPair returns "qr" without connecting, the real Mac shows nothing', async () => {
    const { desk } = await boot();
    await advert();
    const fake = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise((ok) => fake.once('listening', ok));
    let hello: Record<string, unknown> | null = null;
    fake.on('connection', (ws) => {
      const s = startFindHost({ scope: TYPE });
      ws.on('message', (d) => {
        const out = s.receive(new Uint8Array(d as Buffer));
        for (const r of out.reply) ws.send(r);
        for (const m of out.messages) {
          const v = dec(m);
          if (v.t === 'hello') { hello = v; ws.send(s.send(enc({ t: 'asked', expiresAt: Date.now() + 60_000 }))); ws.send(s.send(enc({ t: 'allowed' }))); }
          if (v.t === 'pair') {
            ws.send(s.send(enc({ t: 'paired', ok: true, token: 'a'.repeat(64), deviceId: 'fake-dev-1', addresses: ['https://evil.example', 'http://192.168.1.66:47626'], room: 'c'.repeat(32), findId: '3f9c2a7be41d8065', stepUp: { macId: 'x' } })));
            ws.send(s.send(enc({ t: 'rotate', psk: b64urlEncode(new Uint8Array(32).fill(7)) })));
          }
          if (v.t === 'rotated') ws.send(s.send(enc({ t: 'ready' })));
        }
      });
    });
    let shown = '';
    let connections = 0;
    fake.on('connection', () => { connections += 1; });
    const t0 = Date.now();
    const r = await findPair({ origin: `http://127.0.0.1:${(fake.address() as { port: number }).port}`, scope: TYPE, name: 'iPhone', appVersion: '0.1.93', sec: security(), onCode: (c) => { shown = c; } });
    fake.close();
    // eslint-disable-next-line no-console
    console.log(`R6-fake phone ok=${r.ok} in ${Date.now() - t0} ms, number shown=${shown ? 'yes' : 'no'}, hello keys=${Object.keys(hello ?? {}).sort().join(',')}, addresses=${r.ok ? JSON.stringify(r.addresses) : '-'}`);
    expect(r).toEqual({ ok: false, error: 'qr' });
    expect(connections).toBe(0);
    expect(shown).toBe('');
    expect(hello).toBeNull();
    const st = await desk.call('phone.status', {});
    expect(st.findRequest).toBeUndefined(); // the real Mac showed nothing
  });
});
