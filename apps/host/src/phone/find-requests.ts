import { randomBytes } from 'node:crypto';
import { PHONE_FIND } from '@idx/protocol/config-phone-find';
import type { PhoneStore } from './phone-store.js';

export type FindAnswer = 'allow' | 'deny' | 'expired' | 'gone';
export type FindRefusal = 'ignored' | 'limited' | 'macClosed' | 'busy';

export interface FindRequestsDeps {
  store: PhoneStore;
  now: () => number;
  /** The Mac app is open (its presence report is fresh): only then is there anyone to show the prompt to. */
  macOpen: () => boolean;
  onChange: () => void;
  /** Tests: a shorter life for a request. */
  requestMs?: number | undefined;
}

interface Prompt {
  id: string;
  name: string;
  code: string;
  phoneId: string;
  expiresAt: number;
  timer: ReturnType<typeof setTimeout>;
  settle: (a: FindAnswer) => void;
}

/**
 * IDX-1356: the find prompt on the Mac. At most one on screen; a request lives `requestMs`; repeated requests are throttled per socket
 * address, per phone (its public device key) and in total; three "Not this phone" answers ignore that phone until the owner clears it.
 * Nothing is shown when the Mac app is not open. Only `answer(id, true)` (the owner's click, over the desktop RPC) resolves to allow.
 */
export class FindRequests {
  private current: Prompt | null = null;
  private readonly byAddress = new Map<string, number[]>();
  private readonly byPhone = new Map<string, number[]>();
  private total: number[] = [];

  constructor(private readonly deps: FindRequestsDeps) {}

  private hit(list: number[] | undefined, t: number): number[] {
    return [...(list ?? []).filter((x) => t - x < PHONE_FIND.limits.windowMs), t];
  }

  /** A phone asks. Either a prompt is shown (and `answer` settles with the click, expiry or the phone leaving) or it is refused at once. */
  ask(r: { name: string; code: string; phoneId: string; address: string }): { ok: true; id: string; expiresAt: number; answer: Promise<FindAnswer> } | { ok: false; error: FindRefusal } {
    if (this.deps.store.isFindIgnored(r.phoneId)) return { ok: false, error: 'ignored' };
    const t = this.deps.now();
    const addr = this.hit(this.byAddress.get(r.address), t);
    const phone = this.hit(this.byPhone.get(r.phoneId), t);
    this.total = this.hit(this.total, t);
    this.byAddress.set(r.address, addr);
    this.byPhone.set(r.phoneId, phone);
    if (this.byAddress.size > 500) this.byAddress.clear();
    if (this.byPhone.size > 500) this.byPhone.clear();
    if (addr.length > PHONE_FIND.limits.perAddress || phone.length > PHONE_FIND.limits.perPhone || this.total.length > PHONE_FIND.limits.total) return { ok: false, error: 'limited' };
    if (!this.deps.macOpen()) return { ok: false, error: 'macClosed' };
    if (this.current) return { ok: false, error: 'busy' };
    const ms = this.deps.requestMs ?? PHONE_FIND.requestMs;
    const id = randomBytes(12).toString('hex');
    let settle!: (a: FindAnswer) => void;
    const answer = new Promise<FindAnswer>((resolve) => { settle = resolve; });
    const prompt: Prompt = {
      id, name: r.name, code: r.code, phoneId: r.phoneId, expiresAt: t + ms, settle,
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

  /** The owner's click on the Mac. False when that request is no longer on screen. */
  answer(id: string, allow: boolean): boolean {
    return this.end(id, allow ? 'allow' : 'deny');
  }

  /** The phone left (socket closed, Cancel): its prompt goes away. */
  gone(id: string): void {
    this.end(id, 'gone');
  }

  /** What Settings and the prompt show. Never the phone's key or address. */
  status(): { id: string; name: string; code: string; expiresAt: number } | undefined {
    const p = this.current;
    return p ? { id: p.id, name: p.name, code: p.code, expiresAt: p.expiresAt } : undefined;
  }

  close(): void {
    if (this.current) this.end(this.current.id, 'gone');
  }
}
