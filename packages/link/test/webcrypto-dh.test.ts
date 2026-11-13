import type { webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { LinkError } from '../src/errors.ts';
import { generateX25519, type KeyPair } from '../src/index.ts';
import { startHandshakeForTests } from '../src/noise.ts';
import { startHandshake, webCryptoStaticDh, type StaticDh } from '../src/index.ts';

const NOW = 1_700_000_000_000;

function fixed(seed: number): Uint8Array {
  return Uint8Array.from({ length: 32 }, (_, i) => (i * seed + 3) & 255);
}

function pair(seed: number): KeyPair {
  return generateX25519(() => fixed(seed));
}

function b64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}

async function importStatic(kp: KeyPair): Promise<webcrypto.CryptoKey> {
  return crypto.subtle.importKey(
    'jwk',
    { kty: 'OKP', crv: 'X25519', d: b64url(kp.secretKey), x: b64url(kp.publicKey) },
    { name: 'X25519' },
    false,
    ['deriveBits'],
  );
}

describe('WebCrypto static DH produces the same handshake transcript as the byte implementation', () => {
  const patterns = ['IK', 'IKpsk2'] as const;

  for (const pattern of patterns) {
    it(`${pattern}: initiator static key never enters JS and the messages match`, async () => {
      const init = pair(7);
      const resp = pair(11);
      const ephI = pair(13);
      const ephR = pair(17);
      const psk = pattern === 'IKpsk2' ? fixed(19) : undefined;
      const key = await importStatic(init);
      expect(key.extractable).toBe(false);
      await expect(crypto.subtle.exportKey('pkcs8', key)).rejects.toBeTruthy();

      const byteI = startHandshakeForTests({
        pattern, role: 'initiator', staticKey: init, remoteStatic: resp.publicKey,
        ephemeralKey: ephI, now: NOW, ...(psk ? { psk } : {}),
      });
      const byteR = startHandshakeForTests({
        pattern, role: 'responder', staticKey: resp,
        ephemeralKey: ephR, now: NOW, ...(psk ? { psk: psk.slice() } : {}),
      });
      const m0 = byteI.writeMessage();
      byteR.readMessage(m0);
      const m1 = byteR.writeMessage();
      byteI.readMessage(m1);
      const hash = byteI.handshakeHash;

      let calls = 0;
      const staticDh: StaticDh = {
        async sharedSecret(remote) {
          calls += 1;
          return webCryptoStaticDh(key).sharedSecret(remote);
        },
      };
      const webI = startHandshakeForTests({
        pattern, role: 'initiator',
        staticKey: { publicKey: init.publicKey, secretKey: new Uint8Array(32) },
        remoteStatic: resp.publicKey,
        staticDh,
        ephemeralKey: ephI,
        now: NOW,
        ...(psk ? { psk: psk.slice() } : {}),
      });
      const webR = startHandshakeForTests({
        pattern, role: 'responder', staticKey: resp,
        ephemeralKey: ephR, now: NOW, ...(psk ? { psk: psk.slice() } : {}),
      });
      const w0 = await webI.writeMessageAsync();
      webR.readMessage(w0);
      const w1 = webR.writeMessage();
      await webI.readMessageAsync(w1);
      expect(Buffer.from(w0)).toEqual(Buffer.from(m0));
      expect(Buffer.from(w1)).toEqual(Buffer.from(m1));
      expect(webI.handshakeHash).toEqual(hash);
      expect(calls).toBe(2);
    });

    it(`${pattern}: responder static key uses deriveBits and the messages match`, async () => {
      const init = pair(7);
      const resp = pair(11);
      const ephI = pair(13);
      const ephR = pair(17);
      const psk = pattern === 'IKpsk2' ? fixed(19) : undefined;
      const key = await importStatic(resp);

      const byteI = startHandshakeForTests({
        pattern, role: 'initiator', staticKey: init, remoteStatic: resp.publicKey,
        ephemeralKey: ephI, now: NOW, ...(psk ? { psk } : {}),
      });
      const byteR = startHandshakeForTests({
        pattern, role: 'responder', staticKey: resp,
        ephemeralKey: ephR, now: NOW, ...(psk ? { psk: psk.slice() } : {}),
      });
      const m0 = byteI.writeMessage();
      byteR.readMessage(m0);
      const m1 = byteR.writeMessage();
      byteI.readMessage(m1);

      let calls = 0;
      const staticDh: StaticDh = {
        async sharedSecret(remote) {
          calls += 1;
          return webCryptoStaticDh(key).sharedSecret(remote);
        },
      };
      const webI = startHandshakeForTests({
        pattern, role: 'initiator', staticKey: init, remoteStatic: resp.publicKey,
        ephemeralKey: ephI, now: NOW, ...(psk ? { psk: psk.slice() } : {}),
      });
      const webR = startHandshakeForTests({
        pattern, role: 'responder',
        staticKey: { publicKey: resp.publicKey, secretKey: new Uint8Array(32) },
        staticDh,
        ephemeralKey: ephR,
        now: NOW,
        ...(psk ? { psk: psk.slice() } : {}),
      });
      const w0 = webI.writeMessage();
      await webR.readMessageAsync(w0);
      const w1 = await webR.writeMessageAsync();
      webI.readMessage(w1);
      expect(Buffer.from(w0)).toEqual(Buffer.from(m0));
      expect(Buffer.from(w1)).toEqual(Buffer.from(m1));
      expect(webR.handshakeHash).toEqual(byteR.handshakeHash);
      expect(calls).toBe(2);
    });
  }

  it('production startHandshake accepts staticDh and still rejects an injected ephemeral', async () => {
    const init = pair(7);
    const resp = pair(11);
    const key = await importStatic(init);
    const opts = {
      pattern: 'IK' as const,
      role: 'initiator' as const,
      staticKey: { publicKey: init.publicKey, secretKey: new Uint8Array(32) },
      remoteStatic: resp.publicKey,
      staticDh: webCryptoStaticDh(key),
      now: NOW,
    };
    const hs = startHandshake(opts);
    expect(() => hs.writeMessage()).toThrow(LinkError);
    expect(() => startHandshake({ ...opts, ephemeralKey: pair(13) } as unknown as typeof opts)).toThrow(LinkError);
  });
});
