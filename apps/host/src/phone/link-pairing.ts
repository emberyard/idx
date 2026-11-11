import { createPairingOffer, type PairingOffer } from '@idx/link';
import { LINK_HOST } from '@idx/protocol';
import type { DeviceKind } from './phone-store.js';

/** What the Mac shows before anything is stored. Words come from the handshake hash. */
export interface PairSheet {
  name: string;
  words: readonly [string, string, string, string];
  /** base64url X25519 public key from the handshake (`remoteStatic`). */
  deviceStaticPub: string;
  approvalPub: string;
  kind: DeviceKind;
  /** The line the sheet shows. Pairing has not happened yet. */
  line: string;
}

/**
 * IDX-1185 D11: the Mac is the one that enforces expiry, single use, three attempts and
 * "a new QR cancels the old one", through `@idx/link` `createPairingOffer`.
 */
export class PairingDesk {
  private offer: PairingOffer | null = null;
  sheet: PairSheet | null = null;

  constructor(private readonly opts: { relayHost: string; macStaticPub: Uint8Array; now: () => number }) {}

  /** A new QR cancels the previous offer and any sheet that was waiting. */
  show(): { url: string } {
    this.offer?.cancel();
    this.sheet = null;
    this.offer = createPairingOffer({ relayHost: this.opts.relayHost, macStaticPub: this.opts.macStaticPub, now: this.opts.now() });
    return { url: this.offer.url };
  }

  /** One handshake attempt. Throws `expired`, `reused` or `attempts` from `@idx/link`. */
  beginAttempt(): Uint8Array {
    if (!this.offer) throw new Error('reused');
    return this.offer.beginAttempt(this.opts.now());
  }

  /** Called only after the pairing payload's key matches `remoteStatic`. Does not store the device. */
  stage(sheet: Omit<PairSheet, 'line'>): PairSheet {
    const line = LINK_HOST.copy.pairSheet(sheet.name, sheet.words);
    this.sheet = { ...sheet, line };
    return this.sheet;
  }

  /** The owner pressed Pair. The offer cannot be used again. */
  confirm(): PairSheet {
    const sheet = this.sheet;
    if (!sheet || !this.offer) throw new Error('reused');
    this.offer.complete();
    this.offer = null;
    this.sheet = null;
    return sheet;
  }

  cancel(): void {
    this.offer?.cancel();
    this.offer = null;
    this.sheet = null;
  }
}
