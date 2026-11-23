import { randomBytes, randomInt } from 'node:crypto';
import { PHONE_FIND } from '@idx/protocol/config-phone-find';
import type { PhoneStore } from './phone-store.js';

export type FindAnswer = 'allow' | 'deny' | 'later' | 'expired' | 'gone';
export type FindRefusal = 'ignored' | 'limited' | 'macClosed' | 'busy';

export interface FindRequestsDeps {
  store: PhoneStore;
  now: () => number;
  /** The Mac app is open (its presence report is fresh): only then is there anyone to show the prompt to. */
  macOpen: () => boolean;
  onChange: () => void;
  /** Tests: a shorter life for a request. */
  requestMs?: number | undefined;
  /** Tests: a roomier exchange budget (tests not about the budget). */
  exchanges?: Partial<Record<keyof typeof PHONE_FIND.exchanges, number>> | undefined;
}

interface Prompt {
  id: string;
  name: string;
  code: string;
  /** The code and two decoys, in random order: what the Mac shows. */
  choices: string[];
  phoneId: string;
  expiresAt: number;
  timer: ReturnType<typeof setTimeout>;
  settle: (a: FindAnswer) => void;
}

/** Times in a window, newest last. Keeps at most `keep` keys: an expired key goes first, else the least recently used (never all). */
export class Budget {
  private readonly hits = new Map<string, number[]>();
  constructor(private readonly windowMs: number, private readonly keep: number) {}

  count(key: string, t: number, windowMs = this.windowMs): number {
    return (this.hits.get(key) ?? []).filter((x) => t - x < windowMs).length;
  }

  add(key: string, t: number): void {
    const list = (this.hits.get(key) ?? []).filter((x) => t - x < this.windowMs);
    list.push(t);
    this.hits.delete(key); // re-insert: Map order is least recently used first
    this.hits.set(key, list);
    while (this.hits.size > this.keep) {
      let victim: string | undefined;
      for (const [k, v] of this.hits) if (!v.some((x) => t - x < this.windowMs)) { victim = k; break; }
      this.hits.delete(victim ?? this.hits.keys().next().value!);
    }
  }

  size(): number { return this.hits.size; }
}

/**
 * IDX-1356: the find budget and the prompt on the Mac.
 * - R4-1: every exchange is charged when the Mac sends its half (`charge`, before any number exists on the Mac's side is sent), against a
 *   GLOBAL budget (per minute and per 10 minutes, across all addresses) and a per-address one; one exchange in flight at a time. A dropped
 *   socket is a spent try. Never touches QR pairing.
 * - After the phone's device key has signed the exchange (R4-3): a per-phone limit, the ignore list (three refusals), one prompt at a time.
 * - Nothing is shown when the Mac app is not open. Only `answer(id, pick)` with the exchange's own number resolves to allow.
 */
export class FindRequests {
  private current: Prompt | null = null;
  private readonly byAddress: Budget;
  private readonly byPhone = new Budget(PHONE_FIND.limits.windowMs, PHONE_FIND.limits.keep);
  private global: number[] = [];
  private inFlight: symbol | null = null;

  constructor(private readonly deps: FindRequestsDeps) {
    this.byAddress = new Budget(PHONE_FIND.exchanges.windowMs, deps.exchanges?.keep ?? PHONE_FIND.exchanges.keep);
  }

  /**
   * R4-1: the Mac is about to send its half of an exchange. Charges the budget (global and this address) and takes the one in-flight
   * slot; `release` gives the slot back when that socket ends. Refused when the budget is spent or another exchange is in flight.
   */
  charge(address: string): { ok: true; release: () => void } | { ok: false; error: 'limited' | 'busy' } {
    const t = this.deps.now();
    const E = { ...PHONE_FIND.exchanges, ...this.deps.exchanges };
    this.global = this.global.filter((x) => t - x < E.windowMs);
    if (this.inFlight || this.current) return { ok: false, error: 'busy' };
    const lastMinute = this.global.filter((x) => t - x < E.minuteMs).length;
    if (this.global.length >= E.per10Min || lastMinute >= E.perMinute || this.byAddress.count(address, t) >= E.perAddress) return { ok: false, error: 'limited' };
    this.global.push(t);
    this.byAddress.add(address, t);
    const slot = Symbol('exchange');
    this.inFlight = slot;
    return { ok: true, release: () => { if (this.inFlight === slot) this.inFlight = null; } };
  }

  /** Tests: how many addresses the per-address budget remembers. */
  addressesKept(): number { return this.byAddress.size(); }

  /**
   * A phone whose device key signed this exchange asks. Either a prompt is shown (and `answer` settles with the click, Not now, expiry
   * or the phone leaving) or it is refused at once.
   */
  ask(r: { name: string; code: string; phoneId: string; address: string }): { ok: true; id: string; expiresAt: number; answer: Promise<FindAnswer> } | { ok: false; error: FindRefusal } {
    if (this.deps.store.isFindIgnored(r.phoneId)) return { ok: false, error: 'ignored' };
    const t = this.deps.now();
    if (this.byPhone.count(r.phoneId, t) >= PHONE_FIND.limits.perPhone) return { ok: false, error: 'limited' };
    this.byPhone.add(r.phoneId, t);
    if (!this.deps.macOpen()) return { ok: false, error: 'macClosed' };
    if (this.current) return { ok: false, error: 'busy' };
    const ms = this.deps.requestMs ?? PHONE_FIND.requestMs;
    const id = randomBytes(12).toString('hex');
    let settle!: (a: FindAnswer) => void;
    const answer = new Promise<FindAnswer>((resolve) => { settle = resolve; });
    const prompt: Prompt = {
      id, name: r.name, code: r.code, choices: findChoices(r.code), phoneId: r.phoneId, expiresAt: t + ms, settle,
      timer: setTimeout(() => this.end(id, 'expired'), ms),
    };
    prompt.timer.unref?.();
    this.current = prompt;
    this.deps.onChange();
    return { ok: true, id, expiresAt: prompt.expiresAt, answer };
  }

  private end(id: string, a: FindAnswer): boolean {
    const p = this.current;
    if (!p || p.id !== id) return false;
    this.current = null;
    clearTimeout(p.timer);
    if (a === 'deny') this.deps.store.refuseFind(p.phoneId, p.name, this.deps.now());
    if (a === 'allow') this.deps.store.clearFind(p.phoneId);
    p.settle(a);
    this.deps.onChange();
    return true;
  }

  /**
   * The owner's click on the Mac: the number he picked, or null ("None of these"). Only the exchange's own code allows; a decoy or null
   * ends the request as a refusal. False when that request is no longer on screen.
   */
  answer(id: string, pick: string | null): boolean {
    const p = this.current;
    if (!p || p.id !== id) return false;
    return this.end(id, pick !== null && pick === p.code ? 'allow' : 'deny');
  }

  /** R4-10: Esc or "Not now" on the Mac: the request ends without counting as a refusal against the phone. */
  later(id: string): boolean {
    return this.end(id, 'later');
  }

  /** The phone left (socket closed, Cancel): its prompt goes away. */
  gone(id: string): void {
    this.end(id, 'gone');
  }

  /** What the prompt shows: three numbers, never which one is real, never the phone's key or address. */
  status(): { id: string; name: string; choices: string[]; expiresAt: number } | undefined {
    const p = this.current;
    return p ? { id: p.id, name: shownName(p.name), choices: [...p.choices], expiresAt: p.expiresAt } : undefined;
  }

  close(): void {
    if (this.current) this.end(this.current.id, 'gone');
  }
}

/** R4-10: the phone's name as the Mac shows it: control and format characters out, spaces collapsed, length capped. */
export function shownName(name: string): string {
  const clean = name.replace(/[\t\n\r\v\f\p{Zl}\p{Zp}]/gu, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
  const cut = [...clean].slice(0, PHONE_FIND.nameShownMax).join('');
  return cut.length < clean.length ? `${cut}…` : cut || 'iPhone';
}

/** The code and two different random 6-digit decoys, shuffled (all from the system's secure random source). */
export function findChoices(code: string): string[] {
  const out = new Set<string>([code]);
  while (out.size < 3) out.add(String(randomInt(0, 1_000_000)).padStart(6, '0'));
  const list = [...out];
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = randomInt(0, i + 1);
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  return list;
}
