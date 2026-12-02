import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { WindowChrome } from './TopBar';
import { Sidebar } from '../sidebar/Sidebar';

/** What waits on you is a worded row in the sidebar ("Inbox" with its count) beside New chat and Search; the top band keeps only window controls. */
const now = Date.now();
const projects = { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/code/site' }) };
const waiting = { w: makeSession({ id: 'w', projectId: 'p1', title: 'Send the batch', status: 'needs_you', lastEventAt: now }) };
const state = (n: number) => ({
  recentLoad: { status: 'ready' as const, error: null }, projects, activeProjectId: 'p1', windowProjectIds: ['p1'], sessions: n ? waiting : {},
  attention: n ? [makeAttention({ sessionId: 'w', projectId: 'p1', kind: 'question', since: now })] : [],
});

describe('the Inbox icon replaces the bell', () => {
  it('the top band has no bell; the Inbox is the first icon of the foot, not a row', () => {
    renderWithIdx(<><WindowChrome /><Sidebar /></>, { state: state(1) });
    expect(within(screen.getByTestId('window-chrome')).queryByRole('button', { name: /Needs you/ })).toBeNull();
    const rows = [...document.querySelectorAll('[data-sidebar-edge] [data-kit="row"][data-variant="nav"]')].map((r) => r.querySelector('[data-row-title]')?.textContent);
    expect(rows.slice(0, 3)).toEqual(['New chat', 'Search', 'Projects']);
    expect(screen.getByTestId('sidebar-footer').querySelector('button')).toBe(screen.getByTestId('nav-inbox'));
  });
  it('shows the one Needs you count in words on hover, and no count at zero', () => {
    const { unmount } = renderWithIdx(<Sidebar />, { state: state(1) });
    const count = screen.getByTestId('nav-inbox').querySelector('[data-nav-count]')!;
    expect(count).toHaveTextContent('1');
    expect(screen.getByTestId('nav-inbox').getAttribute('aria-label')).toMatch(/1/);
    unmount();
    renderWithIdx(<Sidebar />, { state: state(0) });
    expect(screen.getByTestId('nav-inbox').querySelector('[data-nav-count]')).toBeNull();
  });
  it('opens the Inbox', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state: state(1) });
    await user.click(screen.getByTestId('nav-inbox'));
    expect(store.getState().view).toBe('home');
  });
});
