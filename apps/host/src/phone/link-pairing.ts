import { createPairingOffer, type PairingOffer } from '@idx/link';
import { LINK_HOST } from '@idx/protocol';
import type { DeviceKind } from './phone-store.js';

/** What the Mac shows before anything is stored. Words come from the handshake hash. */
export interface PairSheet {
  name: string;
  words: readonly [string, string, string, string];
  /** base64url X25519 public key from the handshake (`remoteStatic`). */
  deviceStaticPub: string;
  /** P-256 Secure Enclave key; native devices only. */
  approvalPub?: string | undefined;
  kind: DeviceKind;
  /** The relay session that produced this sheet. Only that session can be confirmed. */
  sessionId: string;
  /** The line the sheet shows. Pairing has not happened yet. */
  line: string;
}

/**
 * IDX-1185 D11: the Mac is the one that enforces expiry, single use, three attempts and
 * "a new QR cancels the old one", through `@idx/link` `createPairingOffer`.
 */
export class PairingDesk {
  private offer: PairingOffer | null = null;
  private kind: DeviceKind | null = null;
  sheet: PairSheet | null = null;

  constructor(private readonly opts: { relayHost: string; macStaticPub: Uint8Array; now: () => number }) {}

  /** A new QR cancels the previous offer and any sheet that was waiting. `kind` is the owner's choice on the Mac. */
  show(kind: DeviceKind = 'native'): { url: string } {
    this.offer?.cancel();
    this.sheet = null;
    this.offer = createPairingOffer({ relayHost: this.opts.relayHost, macStaticPub: this.opts.macStaticPub, now: this.opts.now() });
    this.kind = kind;
    return { url: this.offer.url };
  }

  /** The kind the open QR pairs, or null when no QR is open. */
  get offerKind(): DeviceKind | null {
    return this.offer ? this.kind : null;
  }

  /** One handshake attempt. Throws `expired`, `reused` or `attempts` from `@idx/link`. */
  beginAttempt(): Uint8Array {
    if (!this.offer) throw new Error('reused');
    return this.offer.beginAttempt(this.opts.now());
  }

  /**
   * Called only after the pairing payload's key matches `remoteStatic`. Does not store the device.
   * One sheet per QR: when a second session answers the same QR (someone else holds the secret), the offer is cancelled
   * and null is returned, so the owner can never confirm a sheet other than the one on screen.
   */
  stage(sessionId: string, sheet: Omit<PairSheet, 'line' | 'sessionId'>): PairSheet | null {
    if (!this.offer) return null;
    if (this.sheet && this.sheet.sessionId !== sessionId) { this.cancel(); return null; }
    if (this.sheet) return this.sheet;
    const line = LINK_HOST.copy.pairSheet(sheet.name, LINK_HOST.copy.kind[sheet.kind], sheet.words);
    this.sheet = { ...sheet, sessionId, line };
    return this.sheet;
  }

  /** The owner pressed Pair on the sheet of `sessionId`. The offer cannot be used again. */
  confirm(sessionId: string): PairSheet {
    const sheet = this.sheet;
    if (!sheet || !this.offer || sheet.sessionId !== sessionId) throw new Error('reused');
    this.offer.complete();
    this.offer = null;
    this.kind = null;
    this.sheet = null;
    return sheet;
  }

  cancel(): void {
    this.offer?.cancel();
    this.offer = null;
    this.kind = null;
    this.sheet = null;
  }
}
