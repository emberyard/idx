import { SHIP_HOST } from '@idx/protocol/config-review';

/** The host refused the plan the owner saw (used, forged, expired, or the folder changed): the sheet is read again and shown with the reason, never retried silently. */
export function isPlanRefusal(message: string): boolean {
  const c = SHIP_HOST.copy;
  return [c.noPlan, c.noPrPlan, c.planForged, c.planExpired, c.planStale, c.prGone].some((w) => w !== undefined && message.includes(w));
}
