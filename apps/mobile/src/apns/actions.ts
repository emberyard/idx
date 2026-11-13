import { PHONE_REMOTE } from '@idx/protocol/config';
import { IDX_APPROVAL_CATEGORY, GENERIC_ALERT } from './categories';

export const NOT_SENT = 'Not sent. Your Mac is offline.';
export const STALE_NOTICE = 'Not sent. That alert has expired.';
export const CLOSED_NOTICE = 'Not sent. That request is already closed.';

const PREVIEW_CAP = PHONE_REMOTE.push.apns.previewChars;

export interface DecryptedApproval {
  project: string;
  chat: string;
  commandPreview: string;
  permissionId: string;
  sessionId?: string | undefined;
  risk: string;
  ts: number;
  /** Absent or false: the lock screen shows the project and the risk, not the command. */
  showCommand?: boolean | undefined;
}

/** What the notification service extension writes. A failed decrypt keeps the generic text. */
export function nseText(opened: DecryptedApproval | null): { title: string; body: string } {
  if (!opened) return { title: GENERIC_ALERT.title, body: GENERIC_ALERT.body };
  if (opened.showCommand !== true) return { title: opened.project, body: opened.risk };
  const cut = opened.commandPreview.slice(0, PREVIEW_CAP);
  if (!cut) return { title: opened.project, body: opened.chat };
  return { title: opened.project, body: `${opened.chat}: ${cut}` };
}

/** Review opens the app on the approval card. It does not answer. */
export function reviewOpensCard(opened: DecryptedApproval | null): { screen: 'card'; sessionId: string; permissionId: string } | { screen: 'inbox' } {
  if (!opened?.sessionId) return { screen: 'inbox' };
  return { screen: 'card', sessionId: opened.sessionId, permissionId: opened.permissionId };
}

export type LockScreenSendResult = 'sent' | 'offline' | 'expired' | 'closed' | 'off';

/**
 * Deny from the lock screen. The phone opens the relay only long enough to send the deny.
 * A Mac that cannot be reached is not queued. The host still refuses a stale deny.
 */
export async function lockScreenDeny(input: {
  useAnywhere: boolean;
  send: () => Promise<LockScreenSendResult>;
}): Promise<{ sent: boolean; notice?: string }> {
  if (!input.useAnywhere) return { sent: false, notice: NOT_SENT };
  const result = await input.send();
  if (result === 'sent') return { sent: true };
  if (result === 'expired') return { sent: false, notice: STALE_NOTICE };
  if (result === 'closed') return { sent: false, notice: CLOSED_NOTICE };
  return { sent: false, notice: NOT_SENT };
}

export interface LockScreenResponse {
  actionIdentifier: string;
  notification: {
    request: {
      content: {
        categoryIdentifier?: string | undefined;
        data?: { route?: { sessionId?: string | undefined; permissionId?: string | undefined } | undefined } | undefined;
      };
    };
  };
}

export interface LockScreenDenyRequest {
  id: string;
  permissionId: string;
  decision: 'deny';
  lockScreen: true;
}

function noticeFor(result: LockScreenSendResult): string {
  if (result === 'expired') return STALE_NOTICE;
  if (result === 'closed') return CLOSED_NOTICE;
  return NOT_SENT;
}

/**
 * A Deny on `IDX_APPROVAL` is the only action that answers, and only through the caller's answer path.
 * Anything else on that category opens the card and does not answer. There is no Allow.
 */
export async function onLockScreenResponse(input: {
  response: LockScreenResponse;
  answer: (req: LockScreenDenyRequest) => Promise<LockScreenSendResult>;
  notify: (body: string) => Promise<void>;
  openCard: (card: { screen: 'card'; sessionId: string; permissionId: string } | { screen: 'inbox' }) => void;
}): Promise<{ sent: boolean; notice?: string }> {
  const content = input.response.notification.request.content;
  if (content.categoryIdentifier !== IDX_APPROVAL_CATEGORY) return { sent: false };
  const route = content.data?.route;
  const card = route?.sessionId && route.permissionId
    ? { screen: 'card' as const, sessionId: route.sessionId, permissionId: route.permissionId }
    : { screen: 'inbox' as const };
  if (input.response.actionIdentifier !== 'deny') {
    input.openCard(card);
    return { sent: false };
  }
  if (!route?.sessionId || !route.permissionId) {
    await input.notify(NOT_SENT);
    return { sent: false, notice: NOT_SENT };
  }
  const result = await input.answer({ id: route.sessionId, permissionId: route.permissionId, decision: 'deny', lockScreen: true });
  if (result === 'sent') return { sent: true };
  const notice = noticeFor(result);
  await input.notify(notice);
  return { sent: false, notice };
}
