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
  it('ticket 1840: no second Back to chat button while the header switch is shown; the switch is the way back', async () => {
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
    expect(screen.queryByRole('button', { name: 'Back to chat' })).toBeNull();
    await user.click(await screen.findByRole('radio', { name: 'Chat' }));
    await waitFor(() => expect(client.calls.map((c) => c.method)).toContain('session.returnToChat'));
    expect(store.getState().sessions.s1?.id).toBe('s1');
  });

  // ticket 1845: the terminal never reported in (start failed or timed out), so the session has no handoff.terminalId. The way back used to
  // leave its tab open: the chat stayed on the "Could not start" screen and Chat / Switch to Chat / Back did nothing.
  it('ticket 1845: returning from a terminal that never reported in closes its tab and shows the chat again', async () => {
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
    await user.click(await screen.findByRole('radio', { name: 'Chat' }));
    await waitFor(() => expect(screen.queryByTestId('chat-terminal')).toBeNull());
    expect(store.getState().terminals.p1).toEqual([]);
  });
});
