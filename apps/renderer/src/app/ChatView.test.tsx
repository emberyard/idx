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
  const header = screen.getByRole('banner', { name: 'Chat' });
  expect(header).toHaveTextContent('Add farewell');
  expect(header.nextElementSibling?.contains(screen.getByRole('log', { name: 'Transcript' })) ?? false).toBe(true);
});

it('files dragged over the chat area show a drop zone; dropping attaches them to the composer', async () => {
  const { fireEvent, waitFor } = await import('@testing-library/react');
  const { getPreloadMock } = await import('../test/preloadMock');
  vi.mocked(getPreloadMock().pathForFile).mockImplementation((f: File) => `/Users/r/${f.name}`);
  renderWithIdx(<ChatView />, { state: {
    activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
    projects: { p1: makeProject({ id: 'p1', name: 'site' }) }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'T' }) },
    messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('hi')] })] }, messagesLoad: { s1: { status: 'ready', error: null } },
  } });
  const log = screen.getByRole('log', { name: 'Transcript' });
  const dt = { types: ['Files'], files: [new File(['x'], 'a.png', { type: 'image/png' }), new File(['x'], 'b.md')], dropEffect: 'none' };
  fireEvent.dragEnter(log, { dataTransfer: dt });
  expect(screen.getByTestId('chat-drop-zone')).toHaveTextContent('Drop files or images to attach');
  fireEvent.drop(log, { dataTransfer: dt });
  expect(screen.queryByTestId('chat-drop-zone')).toBeNull();
  await waitFor(() => expect(screen.getByRole('img', { name: 'a.png' })).toBeInTheDocument());
  expect(screen.getByText('b.md')).toBeInTheDocument();
});

it('over the composer slab only the slab overlay shows; a drop there leaves no chat zone behind', async () => {
  const { fireEvent } = await import('@testing-library/react');
  renderWithIdx(<ChatView />, { state: {
    activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
    projects: { p1: makeProject({ id: 'p1', name: 'site' }) }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'T' }) },
    messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('hi')] })] }, messagesLoad: { s1: { status: 'ready', error: null } },
  } });
  const form = screen.getByRole('form', { name: 'Composer' });
  const dt = { types: ['Files'], files: [new File(['x'], 'c.md')], dropEffect: 'none' };
  fireEvent.dragEnter(screen.getByRole('log', { name: 'Transcript' }), { dataTransfer: dt });
  expect(screen.getByTestId('chat-drop-zone')).toBeInTheDocument();
  fireEvent.dragLeave(screen.getByRole('log', { name: 'Transcript' }), { dataTransfer: dt });
  fireEvent.dragEnter(form, { dataTransfer: dt });
  fireEvent.dragOver(form, { dataTransfer: dt });
  expect(screen.queryByTestId('chat-drop-zone')).toBeNull();
  expect(screen.getByText('Drop to attach')).toBeInTheDocument();
  fireEvent.drop(form, { dataTransfer: dt });
  expect(screen.queryByTestId('chat-drop-zone')).toBeNull();
});

it('R2-16: the New chat page is the hero heading, the In choices and the box; no "Start new chats in Bypass?" offer under it', async () => {
  const { createFakeHost } = await import('../test/fakeHost');
  const client = createFakeHost({ 'settings.get': () => ({}) as never });
  renderWithIdx(<ChatView />, { client, state: { activeProjectId: null, windowProjectIds: [], projects: {} } });
  expect(screen.getByTestId('new-chat-heading')).toHaveTextContent('What should we work on today?');
  await new Promise((r) => setTimeout(r, 50));
  expect(screen.queryByText(/Start new chats in Bypass/)).toBeNull();
  expect(client.calls.some((c) => c.method === 'settings.set')).toBe(false);
});
