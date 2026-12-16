import { act, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeAttention, makePermission, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_NAV } from '../store/nav';
import { Sidebar } from './Sidebar';

/*
 * ticket 1748 "Next up": one fixed line names the chat that has waited longest; the others are marked in their own project rows; a click unfolds the list.
 * It finds things by test id and role, not by wording.
 */
const now = Date.now();
const MIN = 60_000;
const projects = {
  p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx', lastOpenedAt: 30 }),
  p2: makeProject({ id: 'p2', name: 'billing', kind: 'repo', path: '/code/billing', lastOpenedAt: 20 }),
};
const waiting = (n: number) => {
  const sessions: Record<string, ReturnType<typeof makeSession>> = { calm: makeSession({ id: 'calm', projectId: 'p1', title: 'Calm one', lastEventAt: now }) };
  const attention = [];
  const permissions: Record<string, ReturnType<typeof makePermission>[]> = {};
  for (let i = 0; i < n; i++) {
    const id = `w${i}`;
    sessions[id] = makeSession({ id, projectId: i % 2 ? 'p2' : 'p1', title: `Waiting ${i}`, status: 'needs_you', lastEventAt: now - i * MIN });
    attention.push(makeAttention({ sessionId: id, projectId: i % 2 ? 'p2' : 'p1', kind: 'permission', since: now - (60 - i) * MIN }));
    permissions[id] = [makePermission({ id: `r${i}`, sessionId: id, ts: now - (60 - i) * MIN, ...(i === 1 ? { tool: 'ExitPlanMode' } : {}) })];
  }
  return { recentLoad: { status: 'ready' as const, error: null }, projects, sessions, attention, permissions, activeProjectId: 'p1', windowProjectIds: ['p1', 'p2'], activeSessionByProject: { p1: 'calm' }, nav: { ...DEFAULT_NAV, expanded: ['p1', 'p2'] } } as never;
};

describe('ticket 1748: Next up', () => {
  it('shows nothing when nothing waits', () => {
    renderWithIdx(<Sidebar />, { state: waiting(0) });
    expect(screen.queryByTestId('next-up')).toBeNull();
    expect(screen.queryByTestId('needs-you-section')).toBeNull();
  });

  it('names how many chats need you (1 and 2+), not one chat title; the Needs you section is gone', () => {
    renderWithIdx(<Sidebar />, { state: waiting(7) });
    const line = screen.getByTestId('next-up');
    expect(line).toHaveAttribute('data-count', '7');
    const btn = screen.getByTestId('next-up-toggle');
    expect(btn.closest('[data-next-up]')!.querySelectorAll('[data-row-title]').length).toBe(1);
    expect(btn).toHaveTextContent('7 chats need you');
    expect(line.querySelector('[data-row-mark-kind], [data-row-mark-shape]')).not.toBeNull(); // the leading state mark stays
    expect(screen.queryByTestId('needs-you-section')).toBeNull();
    expect(screen.queryByTestId('next-up-list')).toBeNull(); // folded at rest: no chat shown twice
  });

  it('says "1 chat needs you" for one', () => {
    renderWithIdx(<Sidebar />, { state: waiting(1) });
    expect(screen.getByTestId('next-up-toggle')).toHaveTextContent('1 chat needs you');
  });

  it('is the same height with 2 or 7 waiting (one fixed class)', () => {
    const a = renderWithIdx(<Sidebar />, { state: waiting(2) });
    const two = document.querySelector('[data-next-up]')!.className;
    a.unmount();
    renderWithIdx(<Sidebar />, { state: waiting(7) });
    expect(document.querySelector('[data-next-up]')!.className).toBe(two);
    expect(two).toContain('h-control');
  });

  it('a click on the line text opens and closes the list (one button with aria-expanded); the rows open their chat', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state: waiting(4) });
    const btn = screen.getByRole('button', { name: '4 chats need you' });
    expect(btn).toHaveAttribute('aria-expanded', 'false');
    await user.click(screen.getByText('4 chats need you'));
    expect(btn).toHaveAttribute('aria-expanded', 'true');
    const list = screen.getByTestId('next-up-list');
    expect([...list.querySelectorAll('[data-next-up-row]')].map((e) => e.getAttribute('data-next-up-row'))).toEqual(['w0', 'w1', 'w2', 'w3']);
    expect(list.querySelector('[data-next-up-row="w1"] [data-row-reason]')).toHaveAttribute('data-row-reason', 'plan');
    expect(store.getState().activeProjectId).toBe('p1');
    await user.click(within(list).getByText('Waiting 1'));
    expect(store.getState().activeProjectId).toBe('p2');
    await user.click(btn);
    expect(screen.queryByTestId('next-up-list')).toBeNull();
  });

  it('Enter and Space toggle it from the keyboard', async () => {
    const { user } = renderWithIdx(<Sidebar />, { state: waiting(3) });
    const btn = screen.getByRole('button', { name: '3 chats need you' });
    btn.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('next-up-list')).toBeInTheDocument();
    await user.keyboard(' ');
    expect(screen.queryByTestId('next-up-list')).toBeNull();
  });

  it('marks every waiting chat in its own project row with the triangle at the right and its word; no edge bar, no dot, no halo, no amber fill in the sidebar', () => {
    renderWithIdx(<Sidebar />, { state: waiting(3) });
    const nav = screen.getByRole('navigation', { name: 'Sidebar' });
    for (const id of ['w0', 'w1', 'w2']) {
      const row = nav.querySelector(`[data-chat-row="${id}"]`)!;
      expect(row.querySelector('[data-row-mark-shape="triangle"]')).not.toBeNull();
      expect(row.querySelector('[data-action-mark] [data-row-mark-shape="triangle"]')).not.toBeNull();
      expect(row.className).not.toMatch(/before:bg-(attn|danger)/);
      expect(row.querySelector('[data-row-reason]')).not.toBeNull();
    }
    expect(nav.querySelector('.ring-attn\\/15, .size-dot-state, [class*="attn-surface"]')).toBeNull();
    expect(nav.querySelector('[data-chat-row="calm"] [data-row-reason]')).toBeNull();
  });

  it('a failed chat is a red cross and Failed, never amber', () => {
    const st = waiting(1) as unknown as { attention: ReturnType<typeof makeAttention>[]; sessions: Record<string, ReturnType<typeof makeSession>>; permissions: Record<string, unknown> };
    st.permissions = {};
    st.attention = [makeAttention({ sessionId: 'w0', projectId: 'p1', kind: 'error', since: now - MIN })];
    st.sessions.w0 = { ...st.sessions.w0!, status: 'error' };
    renderWithIdx(<Sidebar />, { state: st as never });
    const row = document.querySelector('[data-chat-row="w0"]')!;
    expect(row.querySelector('[data-row-mark-shape="cross"]')).not.toBeNull();
    expect(row.querySelector('[data-row-reason]')).toHaveAttribute('data-row-reason', 'error');
    expect(row.className).not.toMatch(/before:bg-(attn|danger)/);
    expect(screen.getByTestId('next-up').querySelector('[data-next-up]')!.className).not.toMatch(/before:bg-(attn|danger)/);
    expect(screen.getByTestId('next-up').querySelector('[data-row-mark-shape="cross"]')).not.toBeNull();
  });

  it('the line moves on to the next chat once the first is answered (nothing opens by itself)', () => {
    const { store } = renderWithIdx(<Sidebar />, { state: waiting(3) });
    expect(screen.getByTestId('next-up-toggle')).toHaveAttribute('data-session', 'w0');
    act(() => store.setState((s) => ({ attention: s.attention.filter((a) => a.sessionId !== 'w0'), permissions: { ...s.permissions, w0: [] }, sessions: { ...s.sessions, w0: { ...s.sessions.w0!, status: 'idle' } } })));
    expect(screen.getByTestId('next-up-toggle')).toHaveAttribute('data-session', 'w1');
    expect(screen.getByTestId('next-up-toggle')).toHaveTextContent('2 chats need you');
    expect(store.getState().activeProjectId).toBe('p1');
  });
});
