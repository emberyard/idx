import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { PHONE_REMOTE, UNITS } from '@idx/protocol/config';

export type PairResult = 'ok' | 'wrong' | 'expired' | 'limited';

/** Upper-case, without spaces or dashes, so a typed "abcd-2345" matches. */
export const normalizeCode = (raw: string): string => raw.toUpperCase().replace(/[\s-]/g, '');

/**
 * IDX-624: one-time pairing codes. Only the newest code works (issuing a new one ends the old one); a code works once and
 * expires after `PHONE_REMOTE.pairing.ttlMs`. Wrong codes are counted per client address and in total; over either limit
 * every attempt is refused (even a right code) until the window passes, so a code cannot be guessed.
 */
export class PairingCodes {
  private current: { code: string; expiresAt: number } | null = null;
  private readonly failuresByAddress = new Map<string, number[]>();
  private failuresTotal: number[] = [];

  constructor(private readonly now: () => number) {}

  issue(): { code: string; expiresAt: number } {
    const { alphabet, codeLength, ttlMs } = PHONE_REMOTE.pairing;
    // A new code is shown on the Mac by the person: it starts a fresh budget of wrong tries (no lockout of the real code).
    this.failuresByAddress.clear();
    this.failuresTotal = [];
    let code = '';
    for (let i = 0; i < codeLength; i += 1) code += alphabet[randomInt(alphabet.length)];
    this.current = { code, expiresAt: this.now() + ttlMs };
    return { ...this.current };
  }

  /** Ends the current code (Settings closed the pairing card, or a phone paired). */
  cancel(): void {
    this.current = null;
  }

  /**
   * IDX-1369 (review 3, F-1): a code that reached this Mac in the clear on the Wi-Fi (an iPhone app without the sealed path) is exposed:
   * when it is the live code, it ends now, so nobody who saw it can redeem it on another path. Anything else (junk, an old code) ends
   * nothing and counts as no try, so a neighbour cannot cancel the owner's QR. True = the live code was ended.
   */
  burnIfLive(raw: string): boolean {
    const current = this.current;
    if (!current || this.now() > current.expiresAt) return false;
    const digest = (v: string): Buffer => createHash('sha256').update(v, 'utf8').digest();
    if (!timingSafeEqual(digest(normalizeCode(raw)), digest(current.code))) return false;
    this.current = null;
    return true;
  }

  consume(raw: string, address: string): PairResult {
    if (this.limited(address)) return 'limited';
    const code = normalizeCode(raw);
    const current = this.current;
    // IDX-1366: compare fixed-length digests. Equal character counts can differ in bytes (`é`), and timingSafeEqual threw on
    // that before the try was counted, so such guesses were free.
    const digest = (v: string): Buffer => createHash('sha256').update(v, 'utf8').digest();
    const matches = current !== null && timingSafeEqual(digest(code), digest(current.code));
    if (!matches) {
      this.fail(address);
      return 'wrong';
    }
    if (this.now() > current.expiresAt) {
      this.current = null;
      return 'expired';
    }
    this.current = null;
    return 'ok';
  }

  /** Pairing is refused now (too many wrong codes in total) until a new code is shown or the window passes. */
  locked(): boolean {
    this.failuresTotal = this.prune(this.failuresTotal);
    if (this.failuresTotal.length >= PHONE_REMOTE.pairing.failuresTotal) return true;
    // Behind Tailscale Serve every phone shares 127.0.0.1, so one address over its limit locks pairing for everyone.
    return [...this.failuresByAddress.values()].some((l) => this.prune(l).length >= PHONE_REMOTE.pairing.failuresPerAddress);
  }

  private prune(list: number[]): number[] {
    const since = this.now() - PHONE_REMOTE.pairing.failureWindowMs;
    return list.filter((t) => t > since);
  }

  private limited(address: string): boolean {
    this.failuresTotal = this.prune(this.failuresTotal);
    const mine = this.prune(this.failuresByAddress.get(address) ?? []);
    this.failuresByAddress.set(address, mine);
    return mine.length >= PHONE_REMOTE.pairing.failuresPerAddress || this.failuresTotal.length >= PHONE_REMOTE.pairing.failuresTotal;
  }

  private fail(address: string): void {
    const t = this.now();
    this.failuresTotal.push(t);
    this.failuresByAddress.set(address, [...(this.failuresByAddress.get(address) ?? []), t]);
  }
}

/** A token bucket: `take()` is false once the burst is spent, refilling at `perSecond`. */
export class TokenBucket {
  private tokens: number;
  private at: number;

  constructor(private readonly perSecond: number, private readonly burst: number, private readonly now: () => number) {
    this.tokens = burst;
    this.at = now();
  }

  take(): boolean {
    const t = this.now();
    this.tokens = Math.min(this.burst, this.tokens + ((t - this.at) / UNITS.secondMs) * this.perSecond);
    this.at = t;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
