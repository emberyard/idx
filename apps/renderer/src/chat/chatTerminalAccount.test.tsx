import { act, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CAPABILITY_COPY, CHAT_TERMINAL, MODEL_SWITCHER } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('../terminal/TerminalView', () => ({ TerminalView: () => <div data-testid="terminal-view" /> }));
vi.mock('../terminal', async (orig) => ({ ...(await orig<typeof import('../terminal')>()), TerminalView: () => <div data-testid="terminal-view" /> }));
const { ChatView } = await import('../app/ChatView');

const main = makeProfile({ id: 'main', label: 'Main', kind: 'claude-subscription' });
const work = makeProfile({ id: 'work', label: 'Work', kind: 'claude-subscription' });

// IDX-1652: a Claude terminal chat has the chat view's own account control and the same warning.
function view(status: 'idle' | 'working') {
  const session = makeSession({ id: 's1', projectId: 'p1', profileId: 'main', providerSessionId: 'prov', status, handoff: { since: 1, terminalId: 't1' } } as never);
  const client = createFakeHost({ 'account.models': (() => ({ models: [], source: 'cli' })) as never, 'session.setAccount': ((p: { sessionId: string; profileId: string }) => ({ ...session, profileId: p.profileId })) as never } as never);
  const r = renderWithIdx(<ChatView />, {
    client,
    state: {
      profiles: [main, work], draft: { model: null, mode: 'ask' as const, profileId: 'main' },
      activeProjectId: 'p1', windowProjectIds: ['p1'], projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
      sessions: { s1: session }, activeSessionByProject: { p1: 's1' },
      terminals: { p1: [{ id: 't1', inChat: true, launch: { type: 'claude-handoff', sessionId: 's1', remoteControl: false } }] },
    },
  });
  return { ...r, client };
}
async function pickWork(user: ReturnType<typeof view>['user']): Promise<void> {
  await user.click(await screen.findByRole('button', { name: /^Account: / }));
  const menu = await screen.findByRole('radiogroup', { name: MODEL_SWITCHER.copy.account.menuLabel });
  await user.click(within(menu).getByRole('radio', { name: /^Work/ }));
}

describe('IDX-1652 account control on a Claude terminal chat', () => {
  it('shows the account control in the terminal header and asks the same warning before switching', async () => {
    const { user, client } = view('idle');
    expect(await screen.findByTestId('chat-terminal')).toBeInTheDocument();
    await pickWork(user);
    const warn = await screen.findByTestId('switch-warning');
    expect(warn).toHaveTextContent("Claude's earlier private thinking");
    expect(client.calls.some((c) => c.method === 'session.setAccount')).toBe(false);
    await user.click(screen.getByRole('button', { name: CAPABILITY_COPY.switch.confirm }));
    await act(async () => undefined);
    expect(client.calls.find((c) => c.method === 'session.setAccount')?.params).toEqual({ sessionId: 's1', profileId: 'work' });
  });

  it('while a turn runs the warning says wait and Continue is disabled', async () => {
    const { user, client } = view('working');
    await pickWork(user);
    expect(await screen.findByTestId('switch-warning')).toHaveTextContent(CHAT_TERMINAL.accountSwitch.busy);
    expect(screen.getByRole('button', { name: CAPABILITY_COPY.switch.confirm })).toBeDisabled();
    expect(client.calls.some((c) => c.method === 'session.setAccount')).toBe(false);
  });
});
