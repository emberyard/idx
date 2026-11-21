import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { SidebarBand } from './TopBar';
import { Sidebar } from '../sidebar/Sidebar';

/** Design v5: the bell is the right end of the sidebar's top band (beside the sidebar toggle), and its list opens downward from there. */
const now = Date.now();
const projects = { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/code/site' }) };
const waiting = { w: makeSession({ id: 'w', projectId: 'p1', title: 'Send the batch', status: 'needs_you', lastEventAt: now }) };
const state = (n: number) => ({
  recentLoad: { status: 'ready' as const, error: null }, projects, activeProjectId: 'p1', windowProjectIds: ['p1'], sessions: n ? waiting : {},
  attention: n ? [makeAttention({ sessionId: 'w', projectId: 'p1', kind: 'question', since: now })] : [],
});

describe('the bell in the sidebar band', () => {
  it('sits after the sidebar toggle in the band, not in the sidebar footer', () => {
    renderWithIdx(<><SidebarBand /><Sidebar /></>, { state: state(1) });
    const band = screen.getByTestId('sidebar-band');
    const bell = within(band).getByTestId('attention-bell');
    const toggle = within(band).getByRole('button', { name: /sidebar/i });
    expect(toggle.compareDocumentPosition(bell) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(screen.getByTestId('sidebar-footer')).queryByTestId('attention-bell')).toBeNull();
    expect(document.querySelectorAll('[data-testid="attention-bell"]')).toHaveLength(1);
  });
  it('shows an amber count when something waits and no badge at zero', () => {
    const { unmount } = renderWithIdx(<SidebarBand />, { state: state(1) });
    expect(screen.getByTestId('attention-badge')).toHaveTextContent('1');
    unmount();
    renderWithIdx(<SidebarBand />, { state: state(0) });
    expect(screen.getByTestId('attention-bell')).toBeInTheDocument();
    expect(screen.queryByTestId('attention-badge')).toBeNull();
  });
  it('opens its list below the bell', async () => {
    const { user } = renderWithIdx(<SidebarBand />, { state: state(1) });
    await user.click(screen.getByTestId('attention-bell'));
    expect(screen.getByTestId('bell-popover')).toBeInTheDocument();
    const panel = document.querySelector('[data-kit="popover"]')!;
    expect(panel.getAttribute('data-side') ?? 'bottom').toBe('bottom');
  });
  it('a band that is sliding out leaves the bell to the sidebar that stays', () => {
    renderWithIdx(<SidebarBand exiting />, { state: state(1) });
    expect(screen.queryByTestId('attention-bell')).toBeNull();
  });
});
