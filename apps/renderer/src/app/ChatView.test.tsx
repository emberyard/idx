import { screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { ChatView } = await import('./ChatView');

it('a session with messages gets the session header row above the transcript (not the empty new-chat state)', () => {
  renderWithIdx(<ChatView />, { state: {
    activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
    projects: { p1: makeProject({ id: 'p1', name: 'site' }) }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'Add farewell' }) },
    messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('hi')] })] }, messagesLoad: { s1: { status: 'ready', error: null } },
  } });
  const header = screen.getByRole('banner', { name: 'Session' });
  expect(header).toHaveTextContent('Add farewell');
  expect(header.nextElementSibling?.contains(screen.getByRole('log', { name: 'Transcript' })) ?? false).toBe(true);
});
