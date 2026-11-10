import { APPROVAL_RISK } from '#config';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import type { Permission } from '../host/rpc';
import { isSeriousRequest, permissionDanger, type RiskLevel } from '../chat/risk';

/**
 * ticket 1163: one risk table for the desktop card, the Inbox row and the phone. Mirrors `phone-core` `riskOf` (a request with no
 * verdict is Medium: a confirm, never claimed to be Low) plus `isSeriousRequest` and a Bypass-held request (both are High).
 */
export type RiskTier = 'low' | 'medium' | 'high';
type Judged = Pick<Permission, 'risk' | 'held' | 'tool' | 'input'>;

export function riskTier(p: Judged): RiskTier {
  if (p.held || isSeriousRequest(p, permissionDanger(p))) return 'high';
  return p.risk ? PHONE_V2.risk[p.risk.level] : 'medium';
}

/** "Low risk" / "Medium risk" / "High risk", the phone's words. */
export function riskWord(p: Judged): string {
  return APPROVAL_FLOW.copy.risk[riskTier(p)];
}

/** The judge level that styles and explains this tier (an unrated request is styled as caution; High always as serious). */
export function tierLevel(tier: RiskTier): RiskLevel {
  return tier === 'low' ? 'safe' : tier === 'high' ? 'serious' : 'caution';
}

/** The hover text of the chip. */
export const riskHint = (p: Judged): string => APPROVAL_RISK[tierLevel(riskTier(p))].hint;
