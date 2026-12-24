import { requestTier, type JudgedRequest } from './approval-tier.js';
import { PHONE_ALERTS, type PhoneAlertCategory } from './config-phone-alerts.js';

/** What the rule reads of a waiting request (a `Permission` fits). */
export interface AlertRequest extends JudgedRequest {
  isQuestion?: boolean | undefined;
  elicitation?: unknown;
  resolvedAs?: unknown;
  description?: string | undefined;
}

/** The one thing a request is about, as the phone's card shows it (the same fields as phone-core `requestDetail`). */
function subject(p: AlertRequest): string {
  const i = (p.input ?? {}) as Record<string, unknown>;
  for (const k of ['command', 'file_path', 'path', 'url', 'pattern', 'query']) if (typeof i[k] === 'string') return i[k];
  return p.description ?? '';
}

const linesOf = (text: string): number =>
  text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / PHONE_ALERTS.commandChars)), 0);

/**
 * Ticket 1899: which buttons an alert for a waiting request gets. The Mac picks them when it sends, and the iPhone app asks again before
 * it answers. `approval` (Allow and Deny) is only for a plain tool request the Mac judged low or medium, that is not held and is short
 * enough to be read whole on the card. Everything else that can be denied is `review`. A question, a form and a plan have no buttons.
 */
export function alertCategoryOf(p: AlertRequest | undefined): Exclude<PhoneAlertCategory, 'finished'> {
  if (!p || p.resolvedAs || p.isQuestion || p.elicitation || p.tool === 'ExitPlanMode') return 'question';
  if (p.held || !p.risk || requestTier(p) === 'high') return 'review';
  return linesOf(subject(p)) > PHONE_ALERTS.commandLines ? 'review' : 'approval';
}
