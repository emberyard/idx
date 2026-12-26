import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Permission } from '@idx/protocol/schemas';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { ConnContext } from './app';
import { PermissionCard } from './parts/PermissionCard';
import { answerUnsent, resetPendingAllows } from './parts/Approve';
import { usePhone, setHome, onSessionEvent } from './store';
import { useAttentionLoad } from './attention';
import { bindOutbox, sendQueue } from './outbox';
import { renderHook, act } from '@testing-library/react';

const perm = { id: 'perm1', sessionId: 's1', tool: 'Bash', title: 'Run the resize', input: { command: 'node scripts/resize.mjs' }, ts: 1, risk: { level: 'caution', reason: 'Runs a script' } } as Permission;

beforeEach(() => {
  resetPendingAllows();
  usePhone.setState({ conn: 'online' });
});

describe('a rejected answer stays on the card', () => {
  it('keeps the card, names the answer, and clears it once the retry is accepted', async () => {
    const call = vi.fn(async (): Promise<unknown> => { throw new Error('connection reset'); });
    render(<ConnContext.Provider value={{ call } as never}><PermissionCard p={perm} sessionId="s1" /></ConnContext.Provider>);
    // IDX-1343: medium with the whole command on the card is one tap.
    fireEvent.click(screen.getByTestId('allow'));
    expect(await screen.findByTestId('answer-retry')).toBeTruthy();
    expect(screen.getByTestId('permission')).toBeTruthy();
    expect(screen.getByTestId('answer-unsent').textContent).toContain(PHONE_WEB.copy.approval.unsentFor(PHONE_WORDS.buttons.allow));
    expect(screen.queryByTestId('allow')).toBeNull();
    expect(screen.queryByTestId('deny')).toBeNull();
    expect(answerUnsent('perm1')?.decision).toBe('allow');
    expect(window.localStorage.getItem(PHONE_WEB.unsentKey)).toContain('perm1');
    call.mockImplementationOnce(async () => ({}));
    fireEvent.click(screen.getByTestId('answer-retry'));
    await screen.findByTestId('allow');
    expect(screen.queryByTestId('answer-retry')).toBeNull();
    expect(answerUnsent('perm1')).toBeUndefined();
  });
});

const open = (call: ReturnType<typeof vi.fn>) => {
  usePhone.setState({ chats: { s1: { messages: [], pending: [perm], streaming: {}, loaded: true } } as never, waiting: { s1: perm } });
  return render(<ConnContext.Provider value={{ call } as never}><PermissionCard p={perm} sessionId="s1" /></ConnContext.Provider>);
};
const allow = () => { fireEvent.click(screen.getByTestId('allow')); };

describe('what the Mac said decides what the card says', () => {
  it('already answered on the Mac: says so, never "didn\'t reach", keeps nothing, and Dismiss drops the card', async () => {
    cleanup();
    open(vi.fn(async (): Promise<unknown> => { throw new Error('Permission already answered'); }));
    allow();
    expect((await screen.findByTestId('answer-elsewhere')).textContent).toContain(PHONE_WEB.copy.approval.answeredElsewhere);
    expect(screen.queryByTestId('answer-unsent')).toBeNull();
    expect(screen.queryByTestId('answer-retry')).toBeNull();
    expect(answerUnsent('perm1')).toBeUndefined();
    fireEvent.click(screen.getByTestId('answer-dismiss'));
    expect(usePhone.getState().waiting.s1).toBeUndefined();
    expect(usePhone.getState().chats.s1?.pending).toEqual([]);
  });

  it('a refusal for another reason shows the reason in words and keeps the buttons', async () => {
    cleanup();
    open(vi.fn(async (): Promise<unknown> => { throw new Error('Forbidden'); }));
    allow();
    expect((await screen.findByRole('alert')).textContent).toContain('This phone cannot do that.');
    expect(answerUnsent('perm1')).toBeUndefined();
    expect(screen.queryByTestId('answer-unsent')).toBeNull();
  });

  it('a kept answer is forgotten when the request is resolved somewhere else', () => {
    cleanup();
    open(vi.fn());
    usePhone.setState({ conn: 'online' });
    window.localStorage.setItem(PHONE_WEB.unsentKey, JSON.stringify({ perm1: 'allow' }));
    onSessionEvent('s1', { type: 'permission', permission: { ...perm, resolvedAs: 'allow' } } as never);
    expect(answerUnsent('perm1')).toBeUndefined();
  });
});

describe('the Inbox badge follows the outbox', () => {
  it('a failed send raises the count and removing it lowers it, with nothing else changing', async () => {
    setHome({ projects: [], sessions: [{ id: 's9', projectId: 'p1', profileId: 'a', kind: 'claude', title: 'Chat', status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false } as never], attention: [], profiles: [] }, Date.now());
    const { result } = renderHook(() => useAttentionLoad());
    const before = result.current.count;
    bindOutbox({ call: () => Promise.reject(new Error('refused')) } as never);
    await act(async () => { sendQueue.add('s9', { text: 'hi' }); });
    expect(result.current.count).toBe(before + 1);
    act(() => { sendQueue.remove(sendQueue.items()[0]!.clientId); });
    expect(result.current.count).toBe(before);
  });
});
