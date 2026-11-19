import { APPROVAL_RISK } from '#config';
import { approvalForCommand, type JudgeContext } from '@idx/protocol/approvals';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import type { Permission } from '../host/rpc';
import { commandIrreversible, isSeriousRequest, permissionDanger, type RiskLevel } from '../chat/risk';

/**
 * ticket 1163: one risk table for the desktop card, the Inbox row and the phone. Mirrors `phone-core` `riskOf` (a request with no
 * verdict is Medium: a confirm, never claimed to be Low) plus `isSeriousRequest` and a Bypass-held request (both are High).
 */
export type RiskTier = 'low' | 'medium' | 'high';
type Judged = Pick<Permission, 'risk' | 'held' | 'tool' | 'input'>;

/** Where a shell command is judged when the card knows the project. Absent: the project root the judge uses for a relative path. */
export const CARD_CWD: JudgeContext = { cwd: '/work/project', home: '/Users/me' };

function shellCommand(p: Pick<Permission, 'tool' | 'input'>): string | null {
  const command = (p.input as { command?: unknown } | null)?.command;
  return p.tool === 'Bash' && typeof command === 'string' ? command : null;
}

const tierOf = (level: 'safe' | 'caution' | 'serious'): RiskTier => (level === 'safe' ? 'low' : level === 'serious' ? 'high' : 'medium');

/**
 * IDX-1212: a shell command's tier comes from the command (`approvalForCommand`), so two stories of `pnpm test` cannot disagree.
 * A command the judge does not know keeps the host verdict. Held and irreversible commands stay High.
 */
export function riskTier(p: Judged, ctx: JudgeContext = CARD_CWD): RiskTier {
  if (p.held || commandIrreversible(shellCommand(p))) return 'high';
  const command = shellCommand(p);
  const derived = command ? approvalForCommand(command, ctx) : null;
  if (derived) return tierOf(derived.level);
  if (isSeriousRequest(p, permissionDanger(p))) return 'high';
  return p.risk ? PHONE_V2.risk[p.risk.level] : 'medium';
}

/** The sentence under the chip. A known shell command uses the shared description, not a fixture string. */
export function riskReason(p: Judged, ctx: JudgeContext = CARD_CWD): string | null {
  if (p.held) return null;
  const command = shellCommand(p);
  const derived = command ? approvalForCommand(command, ctx) : null;
  if (derived) return derived.reason;
  return p.risk?.reason ?? null;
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
