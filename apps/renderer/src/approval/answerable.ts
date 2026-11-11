import type { Permission } from '../host/rpc';

/**
 * ticket 1163: a request that can be answered where it is listed (Allow / Deny): a plain tool permission. A question, a plan or a form needs
 * its chat's full card. Moved here from the old approvals rail so the card and the Inbox rows share one rule.
 */
export const answerable = (p: Permission): boolean =>
  p.elicitation === undefined && p.isQuestion !== true && p.tool !== 'AskUserQuestion' && p.tool !== 'ExitPlanMode';
