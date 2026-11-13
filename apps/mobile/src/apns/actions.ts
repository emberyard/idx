import { GENERIC_ALERT } from './categories';

export const NOT_SENT = 'Not sent. Your Mac is offline.';

export interface DecryptedApproval {
  project: string;
  chat: string;
  commandPreview: string;
  permissionId: string;
  sessionId?: string | undefined;
  risk: string;
  ts: number;
}

/** What the notification service extension writes. A failed decrypt keeps the generic text. */
export function nseText(opened: DecryptedApproval | null): { title: string; body: string } {
  if (!opened) return { title: GENERIC_ALERT.title, body: GENERIC_ALERT.body };
  const preview = opened.commandPreview ? `: ${opened.commandPreview}` : '';
  return { title: opened.project, body: `${opened.chat}${preview}` };
}

/** Review opens the app on the approval card. It does not answer. */
export function reviewOpensCard(opened: DecryptedApproval | null): { screen: 'card'; sessionId: string; permissionId: string } | { screen: 'inbox' } {
  if (!opened?.sessionId) return { screen: 'inbox' };
  return { screen: 'card', sessionId: opened.sessionId, permissionId: opened.permissionId };
}

/**
 * Deny from the lock screen. The phone opens the relay only long enough to send the deny.
 * A Mac that cannot be reached is not queued. The host still refuses a stale deny.
 */
export async function lockScreenDeny(input: {
  useAnywhere: boolean;
  send: () => Promise<'sent' | 'offline' | 'expired'>;
}): Promise<{ sent: boolean; notice?: string }> {
  if (!input.useAnywhere) return { sent: false, notice: NOT_SENT };
  const result = await input.send();
  if (result === 'sent') return { sent: true };
  return { sent: false, notice: NOT_SENT };
}
