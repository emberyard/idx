import { createHash, createVerify, generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PHONE_UPDATES, pickPhoneBundle, type PhoneBundleManifest } from '@idx/protocol/config-phone-updates';
import { openDatabase } from '../src/db/database.js';
import { startGateway, type Gateway } from '../src/phone/gateway.js';
import { PairingCodes } from '../src/phone/pairing.js';
import { PhoneStore } from '../src/phone/phone-store.js';

/** IDX-1113: the Nightly host serves the IDX Nightly iPhone app's updates (expo-updates protocol 1) to paired phones only. */

const freePort = (): Promise<number> => new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); }); });
const get = (port: number, path: string, headers: Record<string, string> = {}): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }> =>
  new Promise((ok, fail) => {
    const r = request({ host: '127.0.0.1', port, path, method: 'GET', headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => ok({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    r.on('error', fail);
    r.end();
  });

const b64url = (b: Buffer | string): string => createHash('sha256').update(b).digest('base64url');
function writeBundle(root: string, name: string, m: Partial<PhoneBundleManifest> & { builtAt: string }): PhoneBundleManifest {
  const dir = join(root, 'phone', name);
  mkdirSync(join(dir, '_expo'), { recursive: true });
  const js = `console.log(${JSON.stringify(name)})`;
  writeFileSync(join(dir, '_expo', 'index.hbc'), js);
  writeFileSync(join(dir, 'secret.txt'), 'never served');
  const manifest: PhoneBundleManifest = {
    schema: 1, id: `00000000-0000-4000-8000-${name.padStart(12, '0').slice(-12)}`, sha: name.padEnd(40, '0'), short: name.slice(0, 9), protocolVersion: 1,
    runtimeVersion: 'rt1', changes: [{ number: 1, title: 'A change' }],
    launchAsset: { file: '_expo/index.hbc', hash: b64url(js), key: 'k', contentType: 'application/javascript' }, assets: [], ...m,
  };
  writeFileSync(join(dir, PHONE_UPDATES.bundleManifest), JSON.stringify(manifest));
  return manifest;
}

/** Split a multipart/mixed body into its parts. */
function parts(body: Buffer, contentType: string): Array<{ headers: Record<string, string>; body: string }> {
  const boundary = /boundary=(.+)$/.exec(contentType)![1]!;
  return body.toString('utf8').split(`--${boundary}`).slice(1, -1).map((chunk) => {
    const [head, ...rest] = chunk.replace(/^\r\n/, '').split('\r\n\r\n');
    const headers: Record<string, string> = {};
    for (const line of head!.split('\r\n')) { const i = line.indexOf(':'); headers[line.slice(0, i).toLowerCase()] = line.slice(i + 1).trim(); }
    return { headers, body: rest.join('\r\n\r\n').replace(/\r\n$/, '') };
  });
}

describe('IDX-1113 Nightly phone updates on the host', () => {
  let dir: string;
  let gw: Gateway;
  let port: number;
  let store: PhoneStore;
  let token: string;
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const expoHeaders = (extra: Record<string, string> = {}) => ({
    'expo-protocol-version': '1', 'expo-platform': 'ios', 'expo-runtime-version': 'rt1', 'expo-expect-signature': 'sig, keyid="idx-nightly", alg="rsa-v1_5-sha256"',
    [PHONE_UPDATES.keyHeader]: createHash('sha256').update(token).digest('hex'), ...extra,
  });

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'idx-nightly-phone-'));
    store = new PhoneStore(openDatabase(join(dir, 'db.sqlite')));
    token = store.add('iPhone', Date.now())!.token;
    port = await freePort();
    gw = await startGateway('127.0.0.1', port, {
      store, pairing: new PairingCodes(Date.now), staticDir: null, now: Date.now, log: () => undefined, onChange: () => undefined,
      upstreamUrl: () => 'ws://127.0.0.1:1', guard: async (_m, p) => ({ ok: true, params: p }), allowedHosts: (p) => new Set([`127.0.0.1:${p}`]),
      nightly: { dir, privateKey: () => keys.privateKey, findByKey: (k) => store.findByHash(k), log: () => undefined },
    });
  });
  afterEach(async () => {
    await gw.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses a phone that is not paired, and the raw token as a key', async () => {
    writeBundle(dir, 'aaa', { builtAt: '2026-11-21T01:00:00Z' });
    expect((await get(port, PHONE_UPDATES.manifestPath, expoHeaders({ [PHONE_UPDATES.keyHeader]: 'f'.repeat(64) }))).status).toBe(401);
    expect((await get(port, PHONE_UPDATES.manifestPath, expoHeaders({ [PHONE_UPDATES.keyHeader]: token }))).status).toBe(401);
    const noKey = expoHeaders(); delete (noKey as Record<string, string>)[PHONE_UPDATES.keyHeader];
    expect((await get(port, PHONE_UPDATES.manifestPath, noKey)).status).toBe(401);
    // A wrong Host (DNS rebinding) is refused before the route.
    expect((await get(port, PHONE_UPDATES.manifestPath, expoHeaders({ host: 'evil.example:80' }))).status).toBe(421);
  });

  it('serves the newest bundle for this runtime, signed, with assets that verify', async () => {
    writeBundle(dir, 'old', { builtAt: '2026-11-21T01:00:00Z' });
    const newest = writeBundle(dir, 'new', { builtAt: '2026-11-21T02:00:00Z' });
    writeBundle(dir, 'other', { builtAt: '2026-11-21T03:00:00Z', runtimeVersion: 'rt2' });
    const r = await get(port, PHONE_UPDATES.manifestPath, expoHeaders());
    expect(r.status).toBe(200);
    expect(r.headers['expo-protocol-version']).toBe('1');
    expect(r.headers['expo-sfv-version']).toBe('0');
    const [part, ext] = parts(r.body, String(r.headers['content-type']));
    expect(part!.headers['content-disposition']).toContain('name="manifest"');
    expect(ext!.headers['content-disposition']).toContain('name="extensions"');
    expect(Object.values(JSON.parse(ext!.body).assetRequestHeaders)).toEqual([{ [PHONE_UPDATES.keyHeader]: expoHeaders()[PHONE_UPDATES.keyHeader] }]);
    const sig = /sig="([^"]+)"/.exec(part!.headers['expo-signature']!)![1]!;
    expect(part!.headers['expo-signature']).toContain(`keyid="${PHONE_UPDATES.keyId}"`);
    const v = createVerify('RSA-SHA256'); v.update(part!.body, 'utf8');
    expect(v.verify(keys.publicKey, sig, 'base64')).toBe(true);
    const m = JSON.parse(part!.body) as { id: string; runtimeVersion: string; launchAsset: { url: string; hash: string }; extra: { idx: { short: string; protocolVersion: number; changes: unknown[] } } };
    expect(m.id).toBe(newest.id);
    expect(m.runtimeVersion).toBe('rt1');
    expect(m.extra.idx).toMatchObject({ short: 'new', protocolVersion: 1 });
    const asset = await get(port, new URL(m.launchAsset.url).pathname, { [PHONE_UPDATES.keyHeader]: expoHeaders()[PHONE_UPDATES.keyHeader]! });
    expect(asset.status).toBe(200);
    expect(b64url(asset.body)).toBe(m.launchAsset.hash);
  });

  it('says no update (signed) when the phone runs it already, or no bundle fits the runtime or protocol', async () => {
    const b = writeBundle(dir, 'cur', { builtAt: '2026-11-21T02:00:00Z' });
    writeBundle(dir, 'future', { builtAt: '2026-11-21T05:00:00Z', protocolVersion: 99 });
    for (const h of [expoHeaders({ 'expo-current-update-id': b.id }), expoHeaders({ 'expo-runtime-version': 'nope' })]) {
      const r = await get(port, PHONE_UPDATES.manifestPath, h);
      const [part] = parts(r.body, String(r.headers['content-type']));
      expect(part!.headers['content-disposition']).toContain('name="directive"');
      expect(JSON.parse(part!.body)).toEqual({ type: 'noUpdateAvailable' });
      expect(part!.headers['expo-signature']).toMatch(/sig="/);
    }
  });

  it('never serves a file a bundle does not list, or outside the phone folder', async () => {
    writeBundle(dir, 'aaa', { builtAt: '2026-11-21T01:00:00Z' });
    writeFileSync(join(dir, 'outside.txt'), 'x');
    const key = { [PHONE_UPDATES.keyHeader]: expoHeaders()[PHONE_UPDATES.keyHeader]! };
    expect((await get(port, `${PHONE_UPDATES.assetsPath}aaa/secret.txt`, key)).status).toBe(404);
    expect((await get(port, `${PHONE_UPDATES.assetsPath}aaa/bundle-manifest.json`, key)).status).toBe(404);
    expect((await get(port, `${PHONE_UPDATES.assetsPath}..%2Foutside.txt`, key)).status).toBe(404);
    expect((await get(port, `${PHONE_UPDATES.assetsPath}aaa/_expo/index.hbc`, key)).status).toBe(200);
  });

  it('answers through Tailscale Serve: the Mac\'s ts.net name, asset links on that https name; Funnel traffic is refused (IDX-1682)', async () => {
    await gw.close();
    const dns = 'mac.tail1.ts.net';
    port = await freePort();
    gw = await startGateway('127.0.0.1', port, {
      store, pairing: new PairingCodes(Date.now), staticDir: null, now: Date.now, log: () => undefined, onChange: () => undefined,
      upstreamUrl: () => 'ws://127.0.0.1:1', guard: async (_m, p) => ({ ok: true, params: p }), allowedHosts: (p) => new Set([`127.0.0.1:${p}`, dns]), macLogin: () => 'owner@example.com',
      nightly: { dir, privateKey: () => keys.privateKey, findByKey: (k) => store.findByHash(k), log: () => undefined },
    });
    writeBundle(dir, 'away', { builtAt: '2026-11-21T02:00:00Z' });
    const viaServe = expoHeaders({ host: dns, 'x-forwarded-proto': 'https', 'tailscale-user-login': 'owner@example.com' });
    const r = await get(port, PHONE_UPDATES.manifestPath, viaServe);
    expect(r.status).toBe(200);
    const [part] = parts(r.body, String(r.headers['content-type']));
    const m = JSON.parse(part!.body) as { launchAsset: { url: string } };
    expect(m.launchAsset.url.startsWith(`https://${dns}${PHONE_UPDATES.assetsPath}`)).toBe(true);
    const asset = await get(port, new URL(m.launchAsset.url).pathname, { host: dns, 'tailscale-user-login': 'owner@example.com', [PHONE_UPDATES.keyHeader]: expoHeaders()[PHONE_UPDATES.keyHeader]! });
    expect(asset.status).toBe(200);
    expect((await get(port, PHONE_UPDATES.manifestPath, { ...viaServe, 'tailscale-funnel-request': '?1' })).status).not.toBe(200);
  });

  it('a host started without the Nightly folder has no such routes', async () => {
    const p2 = await freePort();
    const plain = await startGateway('127.0.0.1', p2, {
      store, pairing: new PairingCodes(Date.now), staticDir: null, now: Date.now, log: () => undefined, onChange: () => undefined,
      upstreamUrl: () => 'ws://127.0.0.1:1', guard: async (_m, p) => ({ ok: true, params: p }), allowedHosts: (p) => new Set([`127.0.0.1:${p}`]),
    });
    try {
      const r = await get(p2, PHONE_UPDATES.manifestPath, expoHeaders());
      expect(r.status).not.toBe(200);
      expect(r.headers['expo-protocol-version']).toBeUndefined();
    } finally { await plain.close(); }
  });

  it('picks by runtime and protocol range, newest first', () => {
    const mk = (builtAt: string, runtimeVersion: string, protocolVersion: number) => ({ builtAt, runtimeVersion, protocolVersion }) as PhoneBundleManifest;
    const list = [mk('2026-11-21T01:00:00Z', 'a', 1), mk('2026-11-21T03:00:00Z', 'a', 2), mk('2026-11-21T02:00:00Z', 'a', 1), mk('2026-11-21T04:00:00Z', 'b', 1)];
    expect(pickPhoneBundle(list, 'a', { current: 1, min: 1 })?.builtAt).toBe('2026-11-21T02:00:00Z');
    expect(pickPhoneBundle(list, 'a', { current: 2, min: 1 })?.builtAt).toBe('2026-11-21T03:00:00Z');
    expect(pickPhoneBundle(list, 'c', { current: 2, min: 1 })).toBeNull();
  });

  it('the Nightly host defaults its phone port beside the stable one; a saved port wins', () => {
    const s = new PhoneStore(openDatabase(join(dir, 'db2.sqlite')), PHONE_UPDATES.nightlyPort);
    expect(s.config().port).toBe(PHONE_UPDATES.nightlyPort);
    s.setConfig({ port: 47700 });
    expect(s.config().port).toBe(47700);
    expect(new PhoneStore(openDatabase(join(dir, 'db3.sqlite'))).config().port).not.toBe(PHONE_UPDATES.nightlyPort);
  });
});
