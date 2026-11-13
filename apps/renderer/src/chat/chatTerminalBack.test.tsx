import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('../terminal/TerminalView', () => ({
  TerminalView: () => <div data-testid="terminal-view" />,
}));
vi.mock('../terminal', async (orig) => ({
  ...(await orig<typeof import('../terminal')>()),
  TerminalView: () => <div data-testid="terminal-view" />,
}));
const { ChatView } = await import('../app/ChatView');

// IDX-1183 R3-07: Show terminal still uses the chat column, and the way back is one control at the top.
describe('IDX-1183 R3-07: back to chat from the terminal view', () => {
  it('Back to chat sits at the top of the terminal and returns to the transcript', async () => {
    const claude = makeProfile();
    const session = makeSession({ id: 's1', projectId: 'p1', providerSessionId: 'prov' });
    const client = createFakeHost({ 'session.returnToChat': () => ({ ...session, handoff: undefined }) });
    const { user, store } = renderWithIdx(
      <ChatView />,
      {
        client,
        state: {
          profiles: [claude], draft: { model: null, mode: 'ask' as const, profileId: claude.id },
          activeProjectId: 'p1', windowProjectIds: ['p1'],
          projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
          sessions: { s1: session }, activeSessionByProject: { p1: 's1' },
          terminals: { p1: [{ id: 't1', inChat: true, launch: { type: 'claude-handoff', sessionId: 's1', remoteControl: false } }] },
        },
      },
    );
    expect(await screen.findByTestId('chat-terminal')).toBeInTheDocument();
    const back = screen.getByRole('button', { name: 'Back to chat' });
    expect(back.compareDocumentPosition((await screen.findByTestId('terminal-view'))) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(back);
    await waitFor(() => expect(client.calls.map((c) => c.method)).toContain('session.returnToChat'));
    expect(store.getState().sessions.s1?.id).toBe('s1');
  });
});
