import { APPROVAL_RISK } from '#config';
import { combineApproval, judgeContextFromWire, type JudgeContext } from '@idx/protocol/approvals';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import type { Permission } from '../host/rpc';
import { commandIrreversible, isSeriousRequest, permissionDanger, type RiskLevel } from '../chat/risk';

/**
 * ticket 1163: one risk table for the desktop card, the Inbox row and the phone. Mirrors `phone-core` `riskOf` (a request with no
 * verdict is Medium: a confirm, never claimed to be Low) plus `isSeriousRequest` and a Bypass-held request (both are High).
 */
export type RiskTier = 'low' | 'medium' | 'high';
type Judged = Pick<Permission, 'risk' | 'held' | 'tool' | 'input' | 'judgeCwd' | 'judgeHome'>;

function shellCommand(p: Pick<Permission, 'tool' | 'input'>): string | null {
  const command = (p.input as { command?: unknown } | null)?.command;
  return p.tool === 'Bash' && typeof command === 'string' ? command : null;
}

/** The folder and home the host judged against. Never a stand-in path. */
export function judgeContextOf(p: Pick<Permission, 'judgeCwd' | 'judgeHome'>, overlay?: JudgeContext | null): JudgeContext | null {
  if (overlay?.cwd && overlay.home) return overlay;
  if (p.judgeCwd && p.judgeHome) return judgeContextFromWire(p.judgeCwd, p.judgeHome);
  return null;
}

const tierOf = (level: 'safe' | 'caution' | 'serious'): RiskTier => (level === 'safe' ? 'low' : level === 'serious' ? 'high' : 'medium');

/**
 * The host's level is a floor. A reading of the command may raise it (a delete, a deploy, an unknown command) and may supply the sentence.
 * It never lowers what the host already decided. A held request stays High.
 */
export function riskTier(p: Judged, ctx?: JudgeContext | null): RiskTier {
  if (p.held || commandIrreversible(shellCommand(p)) || isSeriousRequest(p, permissionDanger(p))) return 'high';
  const shown = combineApproval(shellCommand(p), p.risk ? { level: p.risk.level, reason: p.risk.reason } : null, false, judgeContextOf(p, ctx));
  return tierOf(shown.level);
}

/** The sentence under the chip. The host's sentence stays when the command did not raise the level. */
export function riskReason(p: Judged, ctx?: JudgeContext | null): string | null {
  if (p.held) return null;
  return combineApproval(shellCommand(p), p.risk ? { level: p.risk.level, reason: p.risk.reason } : null, false, judgeContextOf(p, ctx)).reason;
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
