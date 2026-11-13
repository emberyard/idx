import './install-random';
import { assertQrFresh, decodePairingQr, pairingTicket, type KeyPair } from '@idx/link';
import { b64urlEncode } from './b64';
import type { ApprovalEnclave } from './enclave';
import { attachRelay, type RelaySocket } from './relay';
import { freshDeviceKey, openInitiator, type OpenSession } from './session';

export interface PairedRelay {
  macId: string;
  relayHost: string;
  macStaticPub: Uint8Array;
  deviceId: string;
  relayToken: string;
  staticKey: KeyPair;
  approvalPub: string;
  words: readonly [string, string, string, string];
}

const utf8 = new TextEncoder();
const text = new TextDecoder();

/**
 * Scan path for QR v2. The ticket is the bearer. The Mac must press Pair.
 * A cancelled Face ID returns `cancelled` and the socket is closed with nothing else sent.
 */
export async function pairFromQr(opts: {
  url: string;
  name: string;
  now: number;
  sock: RelaySocket;
  enclave: ApprovalEnclave;
  staticKey?: KeyPair;
}): Promise<PairedRelay | 'cancelled' | 'expired' | 'refused'> {
  let qr;
  try { qr = decodePairingQr(opts.url); } catch { return 'refused'; }
  try { assertQrFresh(qr, opts.now); } catch { return 'expired'; }
  const name = opts.name.trim();
  if (name.length === 0 || name.length > 60) return 'refused';
  let approvalPub: string;
  try { approvalPub = await opts.enclave.publicKey(); } catch { return 'refused'; }
  if (approvalPub.length < 40) return 'refused';
  const attested = await opts.enclave.sign(utf8.encode(`idx-pair-v2\0${qr.macId}`));
  if (attested === 'cancelled') return 'cancelled';
  attested.fill(0);
  const staticKey = opts.staticKey ?? freshDeviceKey();
  const session = openInitiator({
    pattern: 'IKpsk2',
    staticKey,
    macStaticPub: qr.macStaticPub,
    secret: qr.secret,
    now: opts.now,
  });
  qr.secret.fill(0);
  const link = attachRelay(opts.sock, {
    onAuthed() {
      if (greeted || !phase) return;
      greeted = true;
      link.sendFrame(session.hello);
    },
    onFrame(body: string) { incoming(body); },
    onClose() { finish('refused'); },
  });
  let settled = false;
  let finish: (v: PairedRelay | 'cancelled' | 'expired' | 'refused') => void = () => undefined;
  const done = new Promise<PairedRelay | 'cancelled' | 'expired' | 'refused'>((resolve) => { finish = (v) => { if (!settled) { settled = true; resolve(v); } }; });
  let phase: OpenSession | null = session;
  let greeted = false;

  const incoming = (body: string): void => {
    if (!phase) return;
    try {
      if (body.startsWith('h.')) {
        phase.readReply(body);
        const payload = JSON.stringify({
          type: 'pair',
          name,
          deviceStaticPub: b64urlEncode(staticKey.publicKey),
          approvalPub,
          kind: 'native',
        });
        const frame = phase.seal(utf8.encode(payload), opts.now);
        link.sendFrame(frame);
        return;
      }
      const plain = text.decode(phase.open(body));
      const msg = JSON.parse(plain) as { type?: unknown; deviceId?: unknown; relayToken?: unknown; macId?: unknown };
      if (msg.type !== 'paired' || typeof msg.deviceId !== 'string' || typeof msg.relayToken !== 'string' || msg.macId !== qr.macId) {
        phase.close();
        finish('refused');
        return;
      }
      const words = phase.words;
      phase.close();
      phase = null;
      finish({
        macId: qr.macId,
        relayHost: qr.relayHost,
        macStaticPub: qr.macStaticPub.slice(),
        deviceId: msg.deviceId,
        relayToken: msg.relayToken,
        staticKey,
        approvalPub,
        words,
      });
    } catch {
      phase?.close();
      phase = null;
      finish('refused');
    }
  };

  const result = await done;
  link.stop();
  return result;
}

/** Bearer for the one-time pairing socket: base64url(HMAC(secret, "relay")). */
export function ticketBearer(secret: Uint8Array): string {
  return b64urlEncode(pairingTicket(secret));
}
