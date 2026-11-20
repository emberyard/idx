import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Permission } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { resetPendingAllows } from './parts/Approve';
import { PermissionCard } from './parts/PermissionCard';
import { NO_SAFETY, usePhone } from './store';

/**
 * IDX-1164 (K4): the approval lock of the phone web app, written BEFORE the kit conversion and passing unchanged after it. Presentation moved; behaviour did not:
 * the answer slots, the 5 s Undo of a low-risk Allow, the confirm sheet of a medium one, Review then press-and-hold for a high one (`PHONE_WEB.holdMs`, an early
 * release sends nothing), Deny always one tap, no Always allow on a high request or a held one, and nothing answering by itself.
 */
const call = vi.fn(async (..._a: unknown[]) => ({}));
const conn = { call, retryNow: vi.fn() } as unknown as Connection;
const perm = (level: 'safe' | 'caution' | 'serious', extra: Record<string, unknown> = {}): Permission =>
  ({ id: 'r1', sessionId: 's1', tool: 'Bash', ts: 1, input: { command: 'git status' }, risk: { level, reason: 'because' }, allowAlways: true, ...extra } as unknown as Permission);
const show = (p: Permission) => render(<ConnContext.Provider value={conn}><PermissionCard sessionId="s1" p={p} /></ConnContext.Provider>);
const answers = () => call.mock.calls.filter((c) => c[0] === 'session.answerPermission').map((c) => (c[1] as { decision: string }).decision);

beforeEach(() => { vi.useFakeTimers(); call.mockClear(); usePhone.setState({ conn: 'online', safety: NO_SAFETY }); });
afterEach(() => { resetPendingAllows(); cleanup(); vi.useRealTimers(); usePhone.setState({ conn: 'connecting', safety: NO_SAFETY }); });

describe('approval lock (phone web)', () => {
  it('the hold time is the shared constant and Undo is the shared 5 s (values unchanged)', () => {
    expect(PHONE_WEB.holdMs).toBe(1200);
    expect(PHONE_CHAT_V2.undoMs).toBe(5000);
  });

  it('low risk: Allow arms a 5 s Undo and sends nothing until it ends; Undo cancels', async () => {
    show(perm('safe'));
    fireEvent.click(screen.getByTestId('allow'));
    expect(screen.getByTestId('allow-undo')).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(PHONE_CHAT_V2.undoMs - 1); });
    expect(answers()).toEqual([]);
    fireEvent.click(screen.getByTestId('allow-undo-btn'));
    await act(async () => { vi.advanceTimersByTime(PHONE_CHAT_V2.undoMs * 2); });
    expect(answers()).toEqual([]);
    fireEvent.click(screen.getByTestId('allow'));
    await act(async () => { vi.advanceTimersByTime(PHONE_CHAT_V2.undoMs); });
    expect(answers()).toEqual(['allow']);
  });

  it('medium risk: Allow opens the confirm sheet with the whole command; it sends only on the sheet\'s Allow', async () => {
    show(perm('caution'));
    fireEvent.click(screen.getByTestId('allow'));
    expect(screen.getByTestId('allow-confirm')).toBeTruthy();
    expect(screen.getByTestId('allow-confirm-command').textContent).toContain('git status');
    expect(answers()).toEqual([]);
    await act(async () => { fireEvent.click(screen.getByTestId('allow-confirm-send')); });
    expect(answers()).toEqual(['allow']);
  });

  it('medium risk: the sheet title takes focus; Deny tells the agent no; the backdrop closes without answering', () => {
    show(perm('caution'));
    fireEvent.click(screen.getByTestId('allow'));
    expect(document.activeElement).toBe(document.getElementById('allow-r1'));
    expect(screen.queryByText('Not now')).toBeNull();
    fireEvent.click(document.querySelector('[data-kit="sheet-backdrop"]')!);
    expect(screen.queryByTestId('allow-confirm')).toBeNull();
    expect(answers()).toEqual([]);
    fireEvent.click(screen.getByTestId('allow'));
    fireEvent.click(screen.getByTestId('allow-confirm-deny'));
    expect(answers()).toEqual(['deny']);
  });

  it('both sheets: Deny first, the decision second, a quiet Decide later and the Escape key close it and send nothing', async () => {
    for (const level of ['caution', 'serious'] as const) {
      show(perm(level));
      fireEvent.click(screen.getByTestId(level === 'serious' ? 'review' : 'allow'));
      const sheet = screen.getByTestId('allow-confirm');
      const deny = within(sheet).getByTestId(level === 'serious' ? 'sheet-deny' : 'allow-confirm-deny');
      const decision = within(sheet).getByTestId('allow-confirm-send');
      expect(deny.compareDocumentPosition(decision) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(within(sheet).getByTestId('allow-confirm-later')).toHaveTextContent(APPROVAL_FLOW.copy.decideLater);
      fireEvent.click(within(sheet).getByTestId('allow-confirm-later'));
      expect(screen.queryByTestId('allow-confirm')).toBeNull();
      fireEvent.click(screen.getByTestId(level === 'serious' ? 'review' : 'allow'));
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByTestId('allow-confirm')).toBeNull();
      expect(answers()).toEqual([]);
      cleanup();
    }
  });

  it('high risk: Review (never Allow) opens the red sheet; the Allow there is a press-and-hold of PHONE_WEB.holdMs; letting go early sends nothing', async () => {
    show(perm('serious'));
    expect(screen.queryByTestId('allow')).toBeNull();
    expect(screen.queryByTestId('always')).toBeNull();
    fireEvent.click(screen.getByTestId('review'));
    const hold = screen.getByTestId('allow-confirm-send');
    fireEvent.pointerDown(hold);
    await act(async () => { vi.advanceTimersByTime(PHONE_WEB.holdMs - 1); });
    fireEvent.pointerUp(hold);
    await act(async () => { vi.advanceTimersByTime(PHONE_WEB.holdMs * 2); });
    expect(answers()).toEqual([]);
    fireEvent.pointerDown(hold);
    await act(async () => { vi.advanceTimersByTime(PHONE_WEB.holdMs); });
    expect(answers()).toEqual(['allow']);
  });

  it('a Bypass-held request is high risk: Review, no Always allow', () => {
    show(perm('safe', { held: { kind: 'network', reason: 'held' } }));
    expect(screen.queryByTestId('allow')).toBeNull();
    expect(screen.queryByTestId('always')).toBeNull();
    expect(screen.getByTestId('review')).toBeTruthy();
  });

  it('Deny is one tap at every risk level and answers deny at once', async () => {
    for (const level of ['safe', 'caution', 'serious'] as const) {
      call.mockClear();
      const { unmount } = show(perm(level));
      await act(async () => { fireEvent.click(screen.getByTestId('deny')); });
      expect(answers()).toEqual(['deny']);
      unmount();
    }
  });

  it('Always allow is offered for low and medium risk only, and is a confirmed answer (the sheet), never one tap', () => {
    show(perm('caution'));
    fireEvent.click(screen.getByTestId('always'));
    expect(screen.getByTestId('allow-confirm')).toBeTruthy();
    expect(answers()).toEqual([]);
  });

  it('buttons are disabled while the Mac is not reachable, and nothing answers by itself', async () => {
    usePhone.setState({ conn: 'offline' });
    show(perm('safe'));
    expect((screen.getByTestId('deny') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('allow') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(answers()).toEqual([]);
  });
});
