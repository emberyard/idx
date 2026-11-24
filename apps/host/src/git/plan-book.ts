import { randomBytes } from 'node:crypto';
import { SHIP_HOST } from '@idx/protocol/config-review';
import { conflict } from '../errors.js';

/**
 * IDX-1166 lane C: the plans the host has handed out. `git.commitPlan` and `pr.plan` each issue a token bound to the chat, to what the plan
 * was made from (a fingerprint of the folder and branch) and to the files it listed; `git.commit` and `pr.create` run only with a token the
 * host issued that still matches. A token made up by a caller, an old one, one for another chat, one whose folder or branch changed, or one
 * already used is refused and nothing runs. In memory only: a restart means "open Commit again".
 */

export type PlanKind = 'commit' | 'pr';

export interface IssuedPlan<T> { token: string; sessionId: string; kind: PlanKind; fingerprint: string; issuedAt: number; data: T }

export class PlanBook {
  /** One live plan per chat and kind: a new plan replaces the old one. */
  private readonly plans = new Map<string, IssuedPlan<unknown>>();

  constructor(private readonly now: () => number) {}

  private key(sessionId: string, kind: PlanKind): string { return `${sessionId}\0${kind}`; }

  issue<T>(sessionId: string, kind: PlanKind, fingerprint: string, data: T): string {
    const token = randomBytes(SHIP_HOST.plan.tokenBytes).toString('hex');
    this.plans.set(this.key(sessionId, kind), { token, sessionId, kind, fingerprint, issuedAt: this.now(), data });
    return token;
  }

  /**
   * The plan this call may act on. `given` = the token the caller sent (absent = the latest plan of this chat). Throws, with plain words, when
   * there is none, it is not the issued one, it expired, or the folder/branch no longer match (`current` = the fingerprint right now).
   */
  check<T>(sessionId: string, kind: PlanKind, given: string | undefined, current: () => Promise<string>): Promise<IssuedPlan<T>> {
    const plan = this.plans.get(this.key(sessionId, kind));
    if (!plan) return Promise.reject(conflict(kind === 'commit' ? SHIP_HOST.copy.noPlan : SHIP_HOST.copy.noPrPlan));
    if (given !== undefined && given !== plan.token) return Promise.reject(conflict(SHIP_HOST.copy.planForged));
    if (this.now() - plan.issuedAt > SHIP_HOST.plan.ttlMs) { this.plans.delete(this.key(sessionId, kind)); return Promise.reject(conflict(SHIP_HOST.copy.planExpired)); }
    return current().then((now) => {
      // A newer plan may have replaced this one while the fingerprint was being read. Do not hand back the old one.
      if (this.plans.get(this.key(sessionId, kind)) !== plan) throw conflict(SHIP_HOST.copy.planStale);
      if (now !== plan.fingerprint) throw conflict(SHIP_HOST.copy.planStale);
      return plan as IssuedPlan<T>;
    });
  }

  /** A plan is good for one use. A token that is no longer the live plan is left alone (a newer plan must survive). */
  consume(sessionId: string, kind: PlanKind, token?: string): void {
    const k = this.key(sessionId, kind);
    if (token !== undefined && this.plans.get(k)?.token !== token) return;
    this.plans.delete(k);
  }

  drop(sessionId: string): void { this.consume(sessionId, 'commit'); this.consume(sessionId, 'pr'); }
}
