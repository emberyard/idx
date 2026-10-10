import { screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { ChatView } = await import('./ChatView');

it('with no projects the primary action is New chat (a sandbox), the secondary Add folder', async () => {
  const { user, client, store } = renderWithIdx(<ChatView />);
  client.handlers['session.quickStart'] = () => ({
    project: makeProject({ id: 'c1', name: 'chat-abc234' }),
    session: makeSession({ id: 'sq', projectId: 'c1' }),
  });
  expect(screen.getByText('No projects yet')).toBeInTheDocument();
  const buttons = screen.getAllByRole('button');
  expect(buttons.map((b) => b.textContent)).toEqual(['New chat', 'Add folder']);
  await user.click(screen.getByRole('button', { name: 'New chat' }));
  expect(client.calls[0]?.method).toBe('session.quickStart');
  expect(store.getState().activeProjectId).toBe('c1');
});

it('Add folder goes through the bridge folder picker', async () => {
  const { user } = renderWithIdx(<ChatView />);
  await user.click(screen.getByRole('button', { name: 'Add folder' }));
  expect(pm().pickFolder).toHaveBeenCalled();
});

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
