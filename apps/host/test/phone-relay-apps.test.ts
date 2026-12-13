import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { Connection, parsePairingUrl } from '@idx/phone-core';
import { ENV_PHONE_LOOPBACK_PAIRING, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import { wayOf } from '@idx/protocol/phone-ways';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { randomBytes } from 'node:crypto';
import { openRelaySocket, pairRelay, relayPartsOf, webRandom } from '@idx/phone-relay/phone';
import { startPhoneRelay, type PhoneRelayServer } from '@idx/phone-relay';
import { startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';

/**
 * IDX-1685: the phone apps' relay path, against a LOCAL relay and the real Mac code. The phone side is exactly what the web and the
 * native app run (`@idx/phone-relay/phone` and phone-core's Connection); only the WebSocket class is Node's.
 */

const freePort = (): Promise<number> => new Promise((ok, fail) => {
  const s = createServer();
  s.once('error', fail);
  s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); });
});

async function until(label: string, pred: () => boolean | Promise<boolean>, ms = 20_000): Promise<void> {
  const start = Date.now();
  for (;;) {
    if (await pred()) return;
    if (Date.now() - start > ms) throw new Error(`timeout: ${label}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

const random = (n: number): Uint8Array => new Uint8Array(randomBytes(n));
const SECRET_TEXT = `needle-${randomBytes(6).toString('hex')}-the-relay-must-never-see-this`;

describe('phone apps through the encrypted relay (local relay)', () => {
  let dataDir = '';
  let host: RunningHost | null = null;
  let desk: RpcClient | null = null;
  let relay: PhoneRelayServer | null = null;
  const conns: Connection[] = [];

  afterEach(async () => {
    delete process.env[ENV_PHONE_LOOPBACK_PAIRING];
    for (const c of conns.splice(0)) c.stop();
    desk?.close();
    await host?.close();
    await relay?.close();
    desk = null; host = null; relay = null;
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });

  it('pairs from the QR, lists chats, sends, receives an event, tries home first, and reconnects when the relay drops; the relay never sees plaintext', async () => {
    const seen: Buffer[] = [];
    const relayPort = await freePort();
    relay = await startPhoneRelay({ port: relayPort, onPayload: (p) => { seen.push(Buffer.from(p)); } });
    dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-phone-relay-apps-')));
    const phoneDir = join(dataDir, 'phone-dist');
    mkdirSync(join(phoneDir, 'assets'), { recursive: true });
    writeFileSync(join(phoneDir, 'index.html'), '<!doctype html><title>phone</title>');
    process.env[ENV_PHONE_LOOPBACK_PAIRING] = '1';
    host = await startHost({
      dataDir, eagerResume: 0, log: () => undefined, phoneDir,
      phoneTailscale: async (port) => ({ installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(port) }),
      drivers: { claude: (id) => new FakeDriver(id, { autoReply: true }) },
    });
    desk = createRpcClient(new WebSocket(host.url));
    await desk.ready;
    const project = await desk.call('project.createSandbox', { name: 'Relay apps' });
    const chat = await desk.call('session.create', { projectId: project.id, kind: 'claude', title: 'Relay chat' });
    const port = await freePort();
    await desk.call('phone.configure', { enabled: true, port, relay: relay.url });
    await until('relay waiting', async () => (await desk!.call('phone.status', {})).relayState === 'waiting');

    // The QR the Mac shows is read by the phone apps' own parser; no crypto is written in the apps.
    const qr = (await desk.call('phone.startPairing', { via: 'relay' })).url;
    const target = parsePairingUrl(qr);
    expect(target?.relay).toBeDefined();
    expect(relayPartsOf(target!.origin)?.roomId).toBe(target!.relay!.roomId);
    expect(wayOf(target!.origin)).toBe('relay');
    const paired = await pairRelay({ relay: target!.relay!, code: target!.code }, {
      name: 'Away phone', appVersion: '1.2.3', protocol: PHONE_COMPAT.protocol, features: PHONE_COMPAT.features.map((f) => f.id),
      random, Ws: WebSocket as never,
    });
    expect(paired.ok).toBe(true);
    if (!paired.ok) return;
    expect(paired.psk).not.toBe(target!.relay!.psk);

    // The phone's connection: home (nothing listens there) first, the relay second, as the apps rank them.
    const deadHome = `http://127.0.0.1:${await freePort()}`;
    const urls = [`${deadHome.replace(/^http/, 'ws')}/ws`, `${target!.origin.slice(PHONE_RELAY.originPrefix.length)}/phone`];
    let relayOpens = 0;
    let unpaired = false;
    const conn = new Connection(urls, async () => true, (url) => {
      if (url.endsWith('/phone')) {
        relayOpens += 1;
        return openRelaySocket(target!.origin, { psk: paired.psk, token: paired.token, random, Ws: WebSocket as never, onUnpaired: () => { unpaired = true; } })!;
      }
      return new WebSocket(url) as never;
    }, undefined, {
      tryMs: () => 400,
      rank: (url) => (url.endsWith('/phone') ? 2 : 0),
    });
    conns.push(conn);
    const events: unknown[] = [];
    conn.on('session.event', (p) => { events.push(p); });
    conn.start();
    await until('online over the relay', () => conn.state === 'online' && conn.activeUrl.endsWith('/phone'));
    expect(wayOf(`${PHONE_RELAY.originPrefix}${conn.activeUrl.slice(0, -'/phone'.length)}`)).toBe('relay');
    expect(unpaired).toBe(false);

    // The web app's page may open the one relay this Mac is set up with (its CSP names it), and no other address.
    const page = await fetch(`http://127.0.0.1:${port}/`, { headers: { Authorization: `Bearer ${paired.token}` } });
    const csp = page.headers.get('content-security-policy') ?? '';
    expect(page.status).toBe(200);
    expect(csp).toContain(`connect-src 'self'`);
    expect(csp).toContain(relay.url);
    expect(csp).not.toContain('wss://relay.example');

    // List chats, send, receive the answer event.
    const list = await conn.call('session.list', {});
    expect(list.some((x) => x.id === chat.id)).toBe(true);
    await conn.call('session.send', { id: chat.id, input: { text: SECRET_TEXT } });
    await until('an event arrives', () => events.length > 0);
    expect(JSON.stringify(events)).toContain(SECRET_TEXT); // the phone, at the other end of the seal, reads it
    const status = await desk.call('phone.status', {});
    expect(status.relayState).toBe('online');
    expect(status.devices[0]?.lastVia).toBe('relay');

    // The relay dropped: the phone and the Mac both reconnect to a relay that comes back on the same address.
    const opensBefore = relayOpens;
    await relay.close();
    await until('phone sees the drop', () => conn.state !== 'online');
    relay = await startPhoneRelay({ port: relayPort, onPayload: (p) => { seen.push(Buffer.from(p)); } });
    await until('phone back online', () => conn.state === 'online' && conn.activeUrl.endsWith('/phone'));
    expect(relayOpens).toBeGreaterThan(opensBefore);
    await until('mac back online', async () => (await desk!.call('phone.status', {})).relayState === 'online');
    const again = await conn.call('session.list', {});
    expect(again.some((x) => x.id === chat.id)).toBe(true);
    expect(unpaired).toBe(false);

    // What the relay forwarded is ciphertext: none of the things the people typed or the credentials appear in it.
    expect(seen.length).toBeGreaterThan(10);
    const wire = Buffer.concat(seen);
    for (const needle of [SECRET_TEXT, 'needle-', 'Relay chat', 'Relay apps', paired.token, paired.psk, target!.relay!.psk, target!.code, 'session.send', 'session.list', 'host.ping']) {
      expect(wire.includes(Buffer.from(needle)), `plaintext on the wire: ${needle}`).toBe(false);
    }
    // The same bytes, as the relay's operator might search them with the text in other encodings.
    expect(wire.toString('latin1').includes(SECRET_TEXT)).toBe(false);
    expect(wire.toString('base64').includes(Buffer.from(SECRET_TEXT).toString('base64').slice(0, 20))).toBe(false);
  }, 60_000);

  it('a phone with the old secret, or without a secure random source, never gets a seal', async () => {
    relay = await startPhoneRelay();
    // No secure source: the web helper says so and the apps open nothing.
    expect(webRandom({})).toBeNull();
    expect(webRandom({ crypto: { getRandomValues: (a: Uint8Array) => a } })).toBeNull(); // an all-zero source is never used
    expect(webRandom({ crypto: { getRandomValues: (a: Uint8Array) => { a.set(randomBytes(a.length)); return a; } } })).not.toBeNull();
    expect(openRelaySocket('https://not-a-relay.example', { psk: 'A'.repeat(43), token: 'x', random })).toBeNull();
    expect(relayPartsOf(`relay+ws://relay.example/v1/rooms/${'ab'.repeat(16)}`)).toBeNull(); // plain ws only on this computer
    expect(relayPartsOf(`relay+wss://relay.example/v1/rooms/${'ab'.repeat(16)}`)?.roomId).toBe('ab'.repeat(16));
  });
});
