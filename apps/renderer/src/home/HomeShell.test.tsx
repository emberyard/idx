import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Sidebar } from '../sidebar/Sidebar';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));

const projects = { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }), p2: makeProject({ id: 'p2', name: 'website', kind: 'repo' }) };
const sessions = {
  s1: makeSession({ id: 's1', projectId: 'p1', title: 'Refactor store', status: 'needs_you' }),
  s2: makeSession({ id: 's2', projectId: 'p2', title: 'Fix login', status: 'idle' }),
};
const attention = [makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'permission', summary: 'Allow Bash?' })];

describe('the shell on Home (IDX-25)', () => {
  it('the sidebar holds no queue of what waits (ticket 1931): the Inbox icon carries the count, no Next up line, no Board row', () => {
    renderWithIdx(<Sidebar />, { state: { activeProjectId: null, windowProjectIds: ['p1', 'p2'], projects, sessions, attention } });
    const nav = screen.getByRole('navigation', { name: 'Sidebar' });
    expect(nav).toHaveAttribute('data-new-chat');
    expect(within(nav).queryByRole('region', { name: 'Next up' })).toBeNull();
    expect(within(nav).getByTestId('nav-inbox')).toBeInTheDocument();
    expect(within(nav).queryByRole('button', { name: 'Board' })).toBeNull();
    expect(within(nav).getByRole('button', { name: 'Settings' })).toBeInTheDocument();
  });
});
