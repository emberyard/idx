import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('../terminal/TerminalView', () => ({ TerminalView: () => <div data-testid="terminal-view" /> }));
vi.mock('../terminal', async (orig) => ({ ...(await orig<typeof import('../terminal')>()), TerminalView: () => <div data-testid="terminal-view" /> }));
const { ChatView } = await import('../app/ChatView');

const view = (agent: 'starting' | 'started' | 'failed' | undefined) => {
  const claude = makeProfile();
  const session = makeSession({ id: 's1', projectId: 'p1', providerSessionId: 'prov', handoff: { terminalId: 't1', since: 1, ...(agent ? { agent } : {}) } });
  const client = createFakeHost({ 'session.returnToChat': () => ({ ...session, handoff: undefined }) });
  const r = renderWithIdx(<ChatView />, {
    client,
    state: {
      profiles: [claude], draft: { model: null, mode: 'ask' as const, profileId: claude.id },
      activeProjectId: 'p1', windowProjectIds: ['p1'], projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
      sessions: { s1: session }, activeSessionByProject: { p1: 's1' },
      terminals: { p1: [{ id: 't1', inChat: true, launch: { type: 'claude-handoff', sessionId: 's1', remoteControl: false } }] },
    },
  });
  return { ...r, client };
};

describe('ticket 1669: a Claude terminal chat shows it is starting, and a start that never came has real exits', () => {
  it('starting: one status line above the terminal; nothing once Claude reported', async () => {
    view('starting');
    expect(await screen.findByTestId('terminal-agent-starting')).toHaveAttribute('role', 'status');
    expect(screen.queryByTestId('terminal-agent-failed')).toBeNull();
  });

  it('started: no starting line and no failure', async () => {
    view('started');
    expect(await screen.findByTestId('chat-terminal')).toBeInTheDocument();
    expect(screen.queryByTestId('terminal-agent-starting')).toBeNull();
    expect(screen.queryByTestId('terminal-agent-failed')).toBeNull();
  });

  it('failed: the failure screen over the terminal; Retry ends this handoff and opens the terminal again', async () => {
    const { user, client } = view('failed');
    const failed = await screen.findByTestId('terminal-agent-failed');
    const card = within(failed).getByRole('alert');
    expect(card).toHaveAttribute('data-start-failure');
    expect(card.querySelector('[data-exit="switch"]')).not.toBeNull(); // Switch to chat (back to the chat view)
    const retry = card.querySelector<HTMLButtonElement>('[data-exit="retry"]');
    expect(retry).not.toBeNull();
    await user.click(retry!);
    await waitFor(() => expect(client.calls.map((c) => c.method)).toContain('session.returnToChat'));
  });
});
