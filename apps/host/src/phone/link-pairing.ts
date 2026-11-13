import { randomBytes } from 'node:crypto';
import { createPairingOffer, decodePairingQr, pairingTicket, type PairingOffer } from '@idx/link';
import { LINK_HOST } from '@idx/protocol';
import { b64urlEncode } from './b64url.js';
import type { DeviceKind } from './phone-store.js';

/** What the Mac shows before anything is stored. Words come from the handshake hash. */
export interface PairSheet {
  /** Random id the Settings page passes back to `confirm`. Only this sheet can be confirmed. */
  id: string;
  name: string;
  words: readonly [string, string, string, string];
  /** base64url X25519 public key from the handshake (`remoteStatic`). */
  deviceStaticPub: string;
  /** P-256 Secure Enclave key; native devices only. */
  approvalPub?: string | undefined;
  kind: DeviceKind;
  /** The relay session that produced this sheet. */
  sessionId: string;
  /** The line the sheet shows. Pairing has not happened yet. */
  line: string;
  /** The sheet dies at this time (ms) if nobody presses Pair. */
  expiresAt: number;
}

/** A QR on screen: what the relay must accept as the one-time pairing ticket. */
export interface OpenQr {
  url: string;
  kind: DeviceKind;
  expiresAt: number;
  /** The relay device id the ticket is registered under. */
  pairId: string;
  /** SHA-256 (hex) of the ticket the phone presents as its bearer: the relay stores only this. */
  ticketHash: string;
}

export type DeskState =
  | { state: 'idle' }
  | { state: 'locked'; until: number }
  | { state: 'qr'; qr: Omit<OpenQr, 'ticketHash' | 'pairId'> }
  | { state: 'sheet'; sheet: Omit<PairSheet, 'sessionId' | 'words'> & { words: string[] } };

export class PairingLocked extends Error {
  constructor(readonly until: number) { super('pairing locked'); }
}

/**
 * IDX-1185 D11 and §5.11: the Mac enforces expiry, single use, three attempts per QR and "a new QR cancels the old one"
 * (through `@idx/link` `createPairingOffer`), plus, across QRs: at most `qrPerWindow` QRs and `failuresPerWindow` failed
 * handshakes in `pairWindowMs`, after which pairing is locked for `pairLockMs`.
 */
export class PairingDesk {
  private offer: PairingOffer | null = null;
  private open: OpenQr | null = null;
  sheet: PairSheet | null = null;
  private shown: number[] = [];
  private failures: number[] = [];
  private lockedUntil = 0;

  constructor(private readonly opts: { relayHost: string; macStaticPub: Uint8Array; now: () => number; sha256Hex: (s: string) => string }) {}

  private recent(list: number[]): number[] {
    const now = this.opts.now();
    return list.filter((t) => now - t < LINK_HOST.pairWindowMs);
  }

  get locked(): boolean {
    return this.opts.now() < this.lockedUntil;
  }

  /** A new QR cancels the previous offer and any sheet that was waiting. `kind` is the owner's choice on the Mac. */
  show(kind: DeviceKind = 'native'): OpenQr {
    const now = this.opts.now();
    if (this.locked) throw new PairingLocked(this.lockedUntil);
    this.shown = [...this.recent(this.shown), now];
    if (this.shown.length > LINK_HOST.qrPerWindow) {
      this.lockedUntil = now + LINK_HOST.pairLockMs;
      this.cancel();
      throw new PairingLocked(this.lockedUntil);
    }
    this.cancel();
    this.offer = createPairingOffer({ relayHost: this.opts.relayHost, macStaticPub: this.opts.macStaticPub, now });
    const qr = decodePairingQr(this.offer.url);
    const ticket = b64urlEncode(pairingTicket(qr.secret));
    qr.secret.fill(0);
    this.open = {
      url: this.offer.url, kind, expiresAt: qr.expiresAtSec * LINK_HOST.msPerSec,
      pairId: `pair-${randomBytes(LINK_HOST.pairIdBytes).toString('hex')}`,
      ticketHash: this.opts.sha256Hex(ticket),
    };
    return this.open;
  }

  /** The QR on screen, or null (none, expired). */
  current(): OpenQr | null {
    if (this.open && this.opts.now() >= this.open.expiresAt && !this.sheet) this.cancel();
    return this.open;
  }

  /** The kind the open QR pairs, or null when no QR is open. */
  get offerKind(): DeviceKind | null {
    return this.current()?.kind ?? null;
  }

  /** One handshake attempt. Throws `expired`, `reused`, `attempts` (from `@idx/link`) or `locked`. */
  beginAttempt(): Uint8Array {
    if (this.locked) throw new Error('locked');
    if (!this.offer) throw new Error('reused');
    return this.offer.beginAttempt(this.opts.now());
  }

  /** A pairing handshake failed (wrong psk, garbage). Too many, across QRs, locks pairing. */
  noteFailure(): void {
    const now = this.opts.now();
    this.failures = [...this.recent(this.failures), now];
    if (this.failures.length >= LINK_HOST.pairFailuresPerWindow) {
      this.lockedUntil = now + LINK_HOST.pairLockMs;
      this.cancel();
    }
  }

  /**
   * Called only after the pairing payload's key matches `remoteStatic`. Does not store the device.
   * One sheet per QR: when a second session answers the same QR (someone else holds the secret), the offer is cancelled
   * and null is returned, so the owner can never confirm a sheet other than the one on screen.
   */
  stage(sessionId: string, sheet: Omit<PairSheet, 'line' | 'sessionId' | 'id' | 'expiresAt'>): PairSheet | null {
    if (!this.offer) return null;
    if (this.sheet && this.sheet.sessionId !== sessionId) { this.cancel(); return null; }
    if (this.sheet) return this.sheet;
    const line = LINK_HOST.copy.pairSheet(sheet.name, LINK_HOST.copy.kind[sheet.kind], sheet.words);
    this.sheet = { ...sheet, sessionId, line, id: randomBytes(LINK_HOST.pairIdBytes).toString('hex'), expiresAt: this.opts.now() + LINK_HOST.sheetTtlMs };
    return this.sheet;
  }

  /** The sheet on screen, or null. An expired sheet is cancelled. */
  pending(): PairSheet | null {
    if (this.sheet && this.opts.now() >= this.sheet.expiresAt) this.cancel();
    return this.sheet;
  }

  /** The owner pressed Pair on sheet `sheetId`. The offer cannot be used again. Throws when that is not the sheet on screen. */
  confirm(sheetId: string): PairSheet {
    const sheet = this.pending();
    if (!sheet || !this.offer || sheet.id !== sheetId) throw new Error('reused');
    this.offer.complete();
    this.offer = null;
    this.sheet = null;
    return sheet;
  }

  /** The relay ticket that must be removed after cancel / complete. */
  takeOpen(): OpenQr | null {
    const o = this.open;
    this.open = null;
    return o;
  }

  cancel(): void {
    this.offer?.cancel();
    this.offer = null;
    this.sheet = null;
    if (this.open) this.closed.push(this.open);
    this.open = null;
  }

  /** QRs whose relay tickets are still registered and must be removed. The link drains this. */
  readonly closed: OpenQr[] = [];

  state(): DeskState {
    if (this.locked) return { state: 'locked', until: this.lockedUntil };
    const sheet = this.pending();
    if (sheet) { const { sessionId: _s, words, ...rest } = sheet; return { state: 'sheet', sheet: { ...rest, words: [...words] } }; }
    const qr = this.current();
    if (qr) return { state: 'qr', qr: { url: qr.url.replace(/([?&]s=)[^&]*/g, '$1'), kind: qr.kind, expiresAt: qr.expiresAt } };
    return { state: 'idle' };
  }

  /** A crash report that stringifies the desk must not include the QR secret. */
  toJSON(): { state: DeskState['state'] } {
    return { state: this.locked ? 'locked' : this.sheet ? 'sheet' : this.open ? 'qr' : 'idle' };
  }
}
