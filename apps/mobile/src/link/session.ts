import './install-random';
import { derivePsk, generateX25519, startHandshake, type KeyPair, type Transport } from '@idx/link';
import { b64urlDecode, b64urlEncode } from './b64';

export interface OpenSession {
  transport: Transport;
  words: readonly [string, string, string, string];
  /** First handshake message, already prefixed `h.` */
  hello: string;
  readReply(body: string): void;
  seal(plain: Uint8Array, now: number): string;
  open(body: string): Uint8Array;
  close(): void;
}

function prefix(kind: 'h' | 't', bytes: Uint8Array): string {
  return `${kind}.${b64urlEncode(bytes)}`;
}

function unwrap(body: string, kind: 'h' | 't'): Uint8Array {
  if (!body.startsWith(`${kind}.`)) throw new Error('frame');
  return b64urlDecode(body.slice(2));
}

/**
 * Phone side of Noise. Pairing is IKpsk2 with the QR psk. A paired phone is IK.
 * Message 1 is empty (D5). A decrypt failure closes the session (D4).
 */
export function openInitiator(opts: {
  pattern: 'IK' | 'IKpsk2';
  staticKey: KeyPair;
  macStaticPub: Uint8Array;
  secret?: Uint8Array;
  now: number;
}): OpenSession {
  const psk = opts.pattern === 'IKpsk2' ? derivePsk(opts.secret ?? new Uint8Array()) : undefined;
  const hs = startHandshake({
    pattern: opts.pattern,
    role: 'initiator',
    staticKey: opts.staticKey,
    remoteStatic: opts.macStaticPub,
    ...(psk ? { psk } : {}),
    now: opts.now,
  });
  if (psk) psk.fill(0);
  const hello = prefix('h', hs.writeMessage());
  let transport: Transport | null = null;
  let dead = false;
  const die = (): void => {
    dead = true;
    try { transport?.close(); } catch { /* already closed */ }
    transport = null;
  };
  return {
    get transport() {
      if (!transport) throw new Error('closed');
      return transport;
    },
    get words() {
      if (!transport) throw new Error('closed');
      return transport.fingerprint;
    },
    hello,
    readReply(body: string): void {
      if (dead) throw new Error('closed');
      try {
        const payload = hs.readMessage(unwrap(body, 'h'));
        if (payload.length !== 0) throw new Error('payload');
        if (!hs.transport) throw new Error('transport');
        transport = hs.transport;
      } catch (err) {
        die();
        throw err;
      }
    },
    seal(plain: Uint8Array, now: number): string {
      if (!transport || dead) throw new Error('closed');
      try {
        return prefix('t', transport.encrypt(plain, now));
      } catch (err) {
        die();
        throw err;
      }
    },
    open(body: string): Uint8Array {
      if (!transport || dead) throw new Error('closed');
      try {
        return transport.decrypt(unwrap(body, 't'));
      } catch (err) {
        die();
        throw err;
      }
    },
    close: die,
  };
}

export function freshDeviceKey(): KeyPair {
  return generateX25519();
}
