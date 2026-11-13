import { describe, expect, it } from '@jest/globals';
import { IDX_APPROVAL_ACTIONS, IDX_APPROVAL_CATEGORY, categoryHasAllow, expoApprovalActions, registerApprovalCategory } from '../src/apns/categories';
import { CLOSED_NOTICE, NOT_SENT, STALE_NOTICE, lockScreenDeny, nseText, onLockScreenResponse, reviewOpensCard } from '../src/apns/actions';

describe('lock-screen notifications', () => {
  const opened = {
    project: 'Yard',
    chat: 'Deploy',
    commandPreview: 'pnpm test',
    permissionId: 'perm-1',
    sessionId: 'chat-9',
    risk: 'high',
    ts: 50,
  };

  it('registers Deny in the background and Review as the foreground action, with no Allow', () => {
    expect(IDX_APPROVAL_CATEGORY).toBe('IDX_APPROVAL');
    const deny = IDX_APPROVAL_ACTIONS.find((a) => a.id === 'deny');
    const review = IDX_APPROVAL_ACTIONS.find((a) => a.id === 'review');
    expect(deny?.options).toEqual(['destructive', 'authenticationRequired']);
    expect(review?.options).toEqual(['foreground']);
    expect(categoryHasAllow(IDX_APPROVAL_ACTIONS)).toBe(false);
  });

  it('a wrong push key stays on the generic text', () => {
    expect(nseText(null)).toEqual({ title: 'IDX', body: 'A chat needs you' });
    expect(JSON.stringify(nseText(null))).not.toContain('pnpm test');
  });

  it('Review opens the card and does not answer', () => {
    expect(reviewOpensCard(opened)).toEqual({ screen: 'card', sessionId: 'chat-9', permissionId: 'perm-1' });
  });

  it('Deny says the Mac is offline when the send does not land, and does not queue', async () => {
    const offline = await lockScreenDeny({ useAnywhere: true, send: async () => 'offline' });
    expect(offline).toEqual({ sent: false, notice: NOT_SENT });
    const stale = await lockScreenDeny({ useAnywhere: true, send: async () => 'expired' });
    expect(stale.sent).toBe(false);
    const sent = await lockScreenDeny({ useAnywhere: true, send: async () => 'sent' });
    expect(sent).toEqual({ sent: true });
    const off = await lockScreenDeny({ useAnywhere: false, send: async () => 'sent' });
    expect(off.sent).toBe(false);
  });

  it('a decrypted payload names the project and the command only when the lock screen is allowed to show the command', () => {
    expect(nseText({ ...opened, showCommand: true })).toEqual({ title: 'Yard', body: 'Deploy: pnpm test' });
    const long = 'x'.repeat(250);
    expect(nseText({ ...opened, showCommand: true, commandPreview: long }).body.endsWith('x'.repeat(200))).toBe(true);
    expect(nseText({ ...opened, showCommand: true, commandPreview: long }).body.length).toBe('Deploy: '.length + 200);
  });

  it('hides the command on the lock screen unless the setting says to show it', () => {
    expect(nseText(opened)).toEqual({ title: 'Yard', body: 'high' });
    expect(JSON.stringify(nseText(opened))).not.toContain('pnpm test');
    expect(JSON.stringify(nseText(opened))).not.toContain('Deploy');
  });

  it('registers IDX_APPROVAL with Deny and Review, and no Allow, through the Expo notifications API', async () => {
    const seen: Array<{ id: string; actions: { identifier: string; buttonTitle: string; options: { isDestructive: boolean; isAuthenticationRequired: boolean; opensAppToForeground: boolean } }[] }> = [];
    await registerApprovalCategory({
      async setNotificationCategoryAsync(identifier, actions) {
        seen.push({ id: identifier, actions });
        return { identifier, actions };
      },
    });
    expect(seen).toEqual([{ id: 'IDX_APPROVAL', actions: expoApprovalActions() }]);
    expect(seen[0]?.actions.map((a) => a.identifier)).toEqual(['deny', 'review']);
    expect(seen[0]?.actions.some((a) => a.identifier === 'allow' || a.buttonTitle === 'Allow')).toBe(false);
    expect(categoryHasAllow(seen[0]?.actions ?? [])).toBe(false);
    const deny = seen[0]?.actions.find((a) => a.identifier === 'deny');
    expect(deny?.options).toEqual({ isDestructive: true, isAuthenticationRequired: true, opensAppToForeground: false });
    const review = seen[0]?.actions.find((a) => a.identifier === 'review');
    expect(review?.options).toEqual({ isDestructive: false, isAuthenticationRequired: false, opensAppToForeground: true });
  });

  it('sends a lock-screen Deny through the answer path, and shows a local notice when the host refuses a stale or closed one', async () => {
    const answers: unknown[] = [];
    const notices: string[] = [];
    const response = {
      actionIdentifier: 'deny',
      notification: { request: { content: { categoryIdentifier: 'IDX_APPROVAL', data: { route: { sessionId: 'chat-9', permissionId: 'perm-1' } } } } },
    };
    const stale = await onLockScreenResponse({
      response,
      answer: async (req) => { answers.push(req); return 'expired'; },
      notify: async (body) => { notices.push(body); },
      openCard: () => { throw new Error('Review was not pressed'); },
    });
    expect(stale).toEqual({ sent: false, notice: STALE_NOTICE });
    expect(notices).toEqual([STALE_NOTICE]);
    expect(answers).toEqual([{ id: 'chat-9', permissionId: 'perm-1', decision: 'deny', lockScreen: true }]);
    const closed = await onLockScreenResponse({
      response,
      answer: async () => 'closed',
      notify: async (body) => { notices.push(body); },
      openCard: () => undefined,
    });
    expect(closed.sent).toBe(false);
    expect(closed.notice).toBe(CLOSED_NOTICE);
    const sent = await onLockScreenResponse({
      response,
      answer: async () => 'sent',
      notify: async () => { throw new Error('a sent deny has no notice'); },
      openCard: () => undefined,
    });
    expect(sent).toEqual({ sent: true });
    let allowCalls = 0;
    const forged = await onLockScreenResponse({
      response: { ...response, actionIdentifier: 'allow' },
      answer: async () => { allowCalls += 1; return 'sent'; },
      notify: async () => undefined,
      openCard: () => undefined,
    });
    expect(forged.sent).toBe(false);
    expect(allowCalls).toBe(0);
    expect(JSON.stringify(IDX_APPROVAL_ACTIONS)).not.toContain('allow');
    expect(JSON.stringify(expoApprovalActions())).not.toContain('"allow"');
  });

  it('Review from the lock screen opens the card and does not answer', async () => {
    let answered = 0;
    const openedCard: unknown[] = [];
    const result = await onLockScreenResponse({
      response: {
        actionIdentifier: 'review',
        notification: { request: { content: { categoryIdentifier: 'IDX_APPROVAL', data: { route: { sessionId: 'chat-9', permissionId: 'perm-1' } } } } },
      },
      answer: async () => { answered += 1; return 'sent'; },
      notify: async () => undefined,
      openCard: (card) => { openedCard.push(card); },
    });
    expect(result).toEqual({ sent: false });
    expect(answered).toBe(0);
    expect(openedCard).toEqual([{ screen: 'card', sessionId: 'chat-9', permissionId: 'perm-1' }]);
    expect(NOT_SENT.length).toBeGreaterThan(0);
  });
});
