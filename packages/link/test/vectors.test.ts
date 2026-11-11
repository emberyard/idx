import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hexToBytes } from '../src/bytes.js';
import { x25519Public, type PatternName } from '../src/index.js';
import { startHandshakeForTests as startHandshake } from '../src/noise.js';

interface VectorMessage { payload: string; ciphertext: string }
interface Vector {
  protocol_name: string;
  init_prologue: string;
  init_static: string;
  init_ephemeral: string;
  init_remote_static: string;
  init_psks?: string[];
  resp_prologue: string;
  resp_static: string;
  resp_ephemeral: string;
  resp_psks?: string[];
  handshake_hash: string;
  messages: VectorMessage[];
}

const load = (name: string) => JSON.parse(readFileSync(new URL(`./vectors/${name}`, import.meta.url), 'utf8')) as { vectors: Vector[] };
const file = load('cacophony-ik.json');
// Second, independent implementation's vector (snow, Rust), different keys and prologue.
const snow = load('snow-ik.json');

function pair(v: Vector) {
  const pattern: PatternName = v.protocol_name.includes('IKpsk2') ? 'IKpsk2' : 'IK';
  const prologue = hexToBytes(v.init_prologue);
  const psk = v.init_psks?.[0] ? hexToBytes(v.init_psks[0]) : undefined;
  const initSk = hexToBytes(v.init_static);
  const respSk = hexToBytes(v.resp_static);
  const initEk = hexToBytes(v.init_ephemeral);
  const respEk = hexToBytes(v.resp_ephemeral);
  const remote = hexToBytes(v.init_remote_static);
  expect(x25519Public(respSk)).toEqual(remote);
  const initiator = startHandshake({
    pattern,
    role: 'initiator',
    staticKey: { secretKey: initSk, publicKey: x25519Public(initSk) },
    remoteStatic: remote,
    prologue,
    ...(psk ? { psk } : {}),
    ephemeralKey: { secretKey: initEk, publicKey: x25519Public(initEk) },
    allowFirstMessagePayload: true,
    now: 1_700_000_000_000,
  });
  const responder = startHandshake({
    pattern,
    role: 'responder',
    staticKey: { secretKey: respSk, publicKey: x25519Public(respSk) },
    prologue: hexToBytes(v.resp_prologue),
    ...(v.resp_psks?.[0] ? { psk: hexToBytes(v.resp_psks[0]) } : {}),
    ephemeralKey: { secretKey: respEk, publicKey: x25519Public(respEk) },
    allowFirstMessagePayload: true,
    now: 1_700_000_000_000,
  });
  return { initiator, responder };
}

describe('cacophony Noise vectors', () => {
  it('covers IK and IKpsk2 with 25519, ChaChaPoly and SHA256', () => {
    expect(file.vectors.map((v) => v.protocol_name)).toEqual([
      'Noise_IK_25519_ChaChaPoly_SHA256',
      'Noise_IKpsk2_25519_ChaChaPoly_SHA256',
    ]);
  });

  for (const v of [...file.vectors, ...snow.vectors.map((x) => ({ ...x, protocol_name: x.protocol_name }))]) {
    it(`${v.protocol_name} (${v.handshake_hash ? 'cacophony' : 'snow'})`, () => {
      const { initiator, responder } = pair(v);
      const now = 1_700_000_000_000;
      // Two handshake messages, then transport messages alternating initiator, responder.
      const m0 = initiator.writeMessage(hexToBytes(v.messages[0]!.payload));
      expect(Buffer.from(m0).toString('hex')).toBe(v.messages[0]!.ciphertext);
      expect(responder.readMessage(m0)).toEqual(hexToBytes(v.messages[0]!.payload));
      const m1 = responder.writeMessage(hexToBytes(v.messages[1]!.payload));
      expect(Buffer.from(m1).toString('hex')).toBe(v.messages[1]!.ciphertext);
      expect(initiator.readMessage(m1)).toEqual(hexToBytes(v.messages[1]!.payload));
      const a = initiator.transport;
      const b = responder.transport;
      expect(a).toBeTruthy();
      expect(b).toBeTruthy();
      if (v.handshake_hash) expect(Buffer.from(a!.handshakeHash).toString('hex')).toBe(v.handshake_hash);
      expect(b!.handshakeHash).toEqual(a!.handshakeHash);
      for (let i = 2; i < v.messages.length; i++) {
        const payload = hexToBytes(v.messages[i]!.payload);
        const sender = i % 2 === 0 ? a! : b!;
        const receiver = i % 2 === 0 ? b! : a!;
        const frame = sender.encrypt(payload, now);
        expect(frame[0]).toBe(0);
        expect(Buffer.from(frame.subarray(1)).toString('hex')).toBe(v.messages[i]!.ciphertext);
        expect(receiver.decrypt(frame)).toEqual(payload);
      }
    });
  }
});
