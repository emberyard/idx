import { combineApproval, judgeContextFromWire, type JudgeContext } from './approvals.js';
import type { ApprovalLevel } from './config.js';
import { describeCommand } from './command-steps.js';
import { APPROVAL_FLOW, DANGER_RULES } from './config-approval-card.js';

/**
 * One risk rating for every surface that shows a request: the desktop card, the Inbox row, the phone web card and the iPhone card.
 * The host's level is a floor. A reading of the command may raise it (a delete, a deploy, an unknown command) and may supply the
 * sentence; it never lowers what the host decided. A held request, a serious verdict, and a delete or spend with no verdict are High.
 * A request with no verdict is Medium: a confirm, never claimed to be Low.
 */
export type RequestTier = 'low' | 'medium' | 'high';

export interface JudgedRequest {
  tool: string;
  input?: unknown;
  risk?: { level: ApprovalLevel; reason?: string | undefined; ruleId?: string | undefined } | null | undefined;
  held?: unknown;
  judgeCwd?: string | undefined;
  judgeHome?: string | undefined;
}

/** The shell command of a Bash request, or null. */
export function shellCommandOf(p: Pick<JudgedRequest, 'tool' | 'input'>): string | null {
  const command = (p.input as { command?: unknown } | null | undefined)?.command;
  return p.tool === 'Bash' && typeof command === 'string' ? command : null;
}

/** The folder and home the host judged against. Never a stand-in path. */
export function judgeContextOf(p: Pick<JudgedRequest, 'judgeCwd' | 'judgeHome'>, overlay?: JudgeContext | null): JudgeContext | null {
  if (overlay?.cwd && overlay.home) return overlay;
  if (p.judgeCwd && p.judgeHome) return judgeContextFromWire(p.judgeCwd, p.judgeHome);
  return null;
}

/** Red is only for a request that deletes or can spend money (by its steps, or the judge's rule for other tools). */
export function requestDanger(p: Pick<JudgedRequest, 'tool' | 'input' | 'risk'>): boolean {
  const command = shellCommandOf(p);
  if (command) return describeCommand(command).danger;
  const rule = p.risk?.ruleId;
  if (!rule) return false;
  if (DANGER_RULES.ids.includes(rule)) return true;
  return rule === 'mcp.serious' && DANGER_RULES.mcpName.test(p.tool);
}

const tierOf = (level: ApprovalLevel): RequestTier => (level === 'safe' ? 'low' : level === 'serious' ? 'high' : 'medium');

/**
 * The tier of one request. `irreversible` lets a surface that reads the command more closely (a hard reset, a force push) raise it
 * to High as well; it can only raise.
 */
export function requestTier(p: JudgedRequest, ctx?: JudgeContext | null, irreversible = false): RequestTier {
  if (p.held || irreversible || p.risk?.level === 'serious' || (!p.risk && requestDanger(p))) return 'high';
  const shown = combineApproval(shellCommandOf(p), p.risk ? { level: p.risk.level, reason: p.risk.reason } : null, false, judgeContextOf(p, ctx));
  return tierOf(shown.level);
}

/** The sentence under the risk words. The host's sentence stays when the command did not raise the level. */
export function requestReason(p: JudgedRequest, ctx?: JudgeContext | null): string | null {
  if (p.held) return null;
  const command = shellCommandOf(p);
  const reason = combineApproval(command, p.risk ? { level: p.risk.level, reason: p.risk.reason } : null, false, judgeContextOf(p, ctx)).reason;
  // ticket 2018: a sentence that is only the command's own first words ("npm run") repeats the line under it.
  return reason && command && `${command.trim()} `.startsWith(`${reason.trim()} `) ? null : reason;
}

/** "Low risk" / "Medium risk" / "High risk". */
export const tierWord = (tier: RequestTier): string => APPROVAL_FLOW.copy.risk[tier];
