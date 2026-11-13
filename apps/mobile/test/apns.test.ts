import { describe, expect, it } from '@jest/globals';
import { IDX_APPROVAL_ACTIONS, IDX_APPROVAL_CATEGORY, categoryHasAllow } from '../src/apns/categories';
import { lockScreenDeny, nseText, reviewOpensCard, NOT_SENT } from '../src/apns/actions';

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

  it('a decrypted payload names the project and the command only after the extension opens it', () => {
    expect(nseText(opened)).toEqual({ title: 'Yard', body: 'Deploy: pnpm test' });
  });
});
