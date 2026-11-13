import type { KeyPair } from '@idx/link';
import { b64urlDecode } from './b64';
import { attachRelay, type RelaySocket } from './relay';
import { openInitiator, type OpenSession } from './session';

/**
 * Noise_IK with the stored device static key. No QR and no new pairing.
 * A missing secret is `repair`: nothing is sent.
 */
export async function resumeRelay(opts: {
  staticKey: KeyPair | null;
  macStaticPub: Uint8Array;
  now: number;
  sock: RelaySocket;
}): Promise<OpenSession | 'repair' | 'refused'> {
  if (!opts.staticKey || opts.staticKey.secretKey.length !== 32) return 'repair';
  const session = openInitiator({
    pattern: 'IK',
    staticKey: opts.staticKey,
    macStaticPub: opts.macStaticPub,
    now: opts.now,
  });
  const link = attachRelay(opts.sock, {
    onAuthed() {
      if (sent) return;
      sent = true;
      link.sendFrame(session.hello);
    },
    onFrame(body: string) {
      try {
        session.readReply(body);
        finish(session);
      } catch {
        session.close();
        finish('refused');
      }
    },
    onClose() { finish('refused'); },
  });
  let sent = false;
  let settled = false;
  let finish: (v: OpenSession | 'refused') => void = () => undefined;
  const done = new Promise<OpenSession | 'refused'>((resolve) => {
    finish = (v) => { if (!settled) { settled = true; resolve(v); } };
  });
  const result = await done;
  if (result === 'refused') link.stop();
  return result;
}

export function macStaticFromHost(encoded: string): Uint8Array | null {
  try {
    const bytes = b64urlDecode(encoded);
    return bytes.length === 32 ? bytes : null;
  } catch {
    return null;
  }
}
