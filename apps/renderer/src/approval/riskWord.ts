import { APPROVAL_RISK } from '#config';
import { judgeContextOf as sharedJudgeContext, requestReason, requestTier, shellCommandOf, type RequestTier } from '@idx/protocol/approval-tier';
import type { JudgeContext } from '@idx/protocol/approvals';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import type { Permission } from '../host/rpc';
import { commandIrreversible, type RiskLevel } from '../chat/risk';

/**
 * ticket 1163: one risk table for the desktop card, the Inbox row and the phone. The rating itself lives in
 * `@idx/protocol/approval-tier` so the iPhone card says the same thing; the desktop adds its closer reading of a shell that cannot be
 * undone (hard reset, force push, format), which can only raise the tier.
 */
export type RiskTier = RequestTier;
type Judged = Pick<Permission, 'risk' | 'held' | 'tool' | 'input' | 'judgeCwd' | 'judgeHome'>;

/** The folder and home the host judged against. Never a stand-in path. */
export function judgeContextOf(p: Pick<Permission, 'judgeCwd' | 'judgeHome'>, overlay?: JudgeContext | null): JudgeContext | null {
  return sharedJudgeContext(p, overlay);
}

/**
 * The host's level is a floor. A reading of the command may raise it (a delete, a deploy, an unknown command) and may supply the sentence.
 * It never lowers what the host already decided. A held request stays High.
 */
export function riskTier(p: Judged, ctx?: JudgeContext | null): RiskTier {
  return requestTier(p, ctx, commandIrreversible(shellCommandOf(p)));
}

/** The sentence under the chip. The host's sentence stays when the command did not raise the level. */
export function riskReason(p: Judged, ctx?: JudgeContext | null): string | null {
  return requestReason(p, ctx);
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
