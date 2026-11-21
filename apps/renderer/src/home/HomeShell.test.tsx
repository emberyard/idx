import { act, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Sidebar } from '../sidebar/Sidebar';
import { ProjectStrip } from '../shell/ProjectStrip';
import { StatusStrip } from '../shell/StatusStrip';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));

const projects = { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }), p2: makeProject({ id: 'p2', name: 'website', kind: 'repo' }) };
const sessions = {
  s1: makeSession({ id: 's1', projectId: 'p1', title: 'Refactor store', status: 'needs_you' }),
  s2: makeSession({ id: 's2', projectId: 'p2', title: 'Fix login', status: 'idle' }),
};
const attention = [makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'permission', summary: 'Allow Bash?' })];

describe('the shell on Home (IDX-25)', () => {
  it('the sidebar pins Needs you (one list, IDX-1163); no Inbox or Board row (owner, 21 Nov: the status strip and the group say what needs you)', () => {
    renderWithIdx(<Sidebar />, { state: { activeProjectId: null, windowProjectIds: ['p1', 'p2'], projects, sessions, attention } });
    const nav = screen.getByRole('navigation', { name: 'Sidebar' });
    expect(nav).toHaveAttribute('data-new-chat');
    expect(within(nav).getByRole('region', { name: 'Needs you' })).toBeInTheDocument();
    expect(within(nav).queryByRole('button', { name: /^Inbox/ })).toBeNull();
    expect(within(nav).queryByRole('button', { name: 'Board' })).toBeNull();
    expect(within(nav).getByRole('button', { name: 'Settings' })).toBeInTheDocument();
  });
  it('the Inbox is one click from the status strip', async () => {
    const { user, store } = renderWithIdx(<StatusStrip />, { state: { activeProjectId: null, windowProjectIds: ['p1'], projects, sessions, attention } });
    await user.click(document.querySelector('[data-status-counts]') as HTMLElement);
    expect(store.getState().view).toBe('home');
  });
  it('the strip keeps every tab and shows none active', () => {
    const { store } = renderWithIdx(<ProjectStrip />, { state: { activeProjectId: 'p1', windowProjectIds: ['p1', 'p2'], projects } });
    expect(screen.getByRole('tab', { name: /idx/ })).toHaveAttribute('aria-selected', 'true');
    act(() => { store.setState({ activeProjectId: null }); });
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(2);
    for (const t of tabs) expect(t).toHaveAttribute('aria-selected', 'false');
  });
});
