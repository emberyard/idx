import { screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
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
