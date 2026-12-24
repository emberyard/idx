import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DEFAULT_NAV } from '../store/nav';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Sidebar } from './Sidebar';

/** ticket 1931: the sidebar lists projects and chats only; what a chat is doing marks its own row and never moves it. */
const now = Date.now();
const chat = (id: string, o: object) => makeSession({ id, projectId: 'p1', title: id, lastEventAt: now, ...o });
const state = {
  recentLoad: { status: 'ready' as const, error: null },
  activeProjectId: 'p1', windowProjectIds: ['p1'], nav: { ...DEFAULT_NAV, expanded: ['p1'] },
  projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/a' }) },
  sessions: { a: chat('a', { createdAt: 3, status: 'working' }), b: chat('b', { createdAt: 2 }), c: chat('c', { createdAt: 1, status: 'needs_you' }) },
  attention: [makeAttention({ sessionId: 'b', projectId: 'p1', kind: 'done' }), makeAttention({ sessionId: 'c', projectId: 'p1', kind: 'question' })],
};

describe('ticket 1931: the sidebar holds chats in their places', () => {
  it('no Needs you, To review or Working group: each chat once, in order, with one mark; Inbox counts what waits', () => {
    renderWithIdx(<Sidebar />, { state });
    const nav = screen.getByRole('navigation', { name: 'Sidebar' });
    const rows = [...nav.querySelectorAll('[data-chat-row]')];
    expect(rows.map((r) => r.getAttribute('data-chat-row'))).toEqual(['a', 'b', 'c']);
    expect(rows.map((r) => [...r.querySelectorAll('[data-row-mark-kind]')].map((m) => m.getAttribute('data-row-mark-kind')))).toEqual([['running'], ['unread'], ['needs']]);
    expect(nav.querySelector('[data-work-group], [data-sidebar-section="needs-you"], [data-action-mark]')).toBeNull();
    expect(within(nav).getByTestId('nav-inbox')).toHaveTextContent('Inbox1');
  });
});
