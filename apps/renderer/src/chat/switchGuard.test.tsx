import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CHAT_TERMINAL } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { chatSwitchBusy } from './switchGuard';

vi.mock('../terminal/TerminalView', () => ({ TerminalView: () => <div data-testid="terminal-view" /> }));
vi.mock('../terminal', async (orig) => ({ ...(await orig<typeof import('../terminal')>()), TerminalView: () => <div data-testid="terminal-view" /> }));
const { ChatView } = await import('../app/ChatView');

const ID = '01a16831-a12e-75d2-b470-ee475a2804a6';
const setup = (status: 'idle' | 'working' | 'needs_you', inTerminal = false) => {
  const claude = makeProfile();
  const session = makeSession({ id: 's1', projectId: 'p1', providerSessionId: ID, status });
  const client = createFakeHost({ 'session.returnToChat': () => ({ ...session, handoff: undefined }) });
  const r = renderWithIdx(<ChatView />, {
    client,
    state: {
      profiles: [claude], draft: { model: null, mode: 'ask' as const, profileId: claude.id },
      activeProjectId: 'p1', windowProjectIds: ['p1'], projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
      sessions: { s1: session }, activeSessionByProject: { p1: 's1' },
      messages: { s1: [makeMessage({ id: 'm1', sessionId: 's1', role: 'user', parts: [textPart('hi')] })] }, messagesLoad: { s1: { status: 'ready' as const, error: null } },
      ...(inTerminal ? { terminals: { p1: [{ id: 't1', inChat: true, launch: { type: 'claude-handoff', sessionId: 's1', remoteControl: false } }] } } : {}),
    },
  });
  return { ...r, client, session };
};

describe('IDX-1840: switching Chat | Terminal on a busy chat asks first', () => {
  it('pure: working, waiting and background work are busy; a quiet chat is not', () => {
    const s = (status: string) => ({ sessions: { s1: makeSession({ id: 's1', status: status as 'idle' }) }, chatAgents: {} });
    expect(chatSwitchBusy(s('working'), 's1')).toBe('working');
    expect(chatSwitchBusy(s('needs_you'), 's1')).toBe('waiting');
    expect(chatSwitchBusy(s('idle'), 's1')).toBeNull();
  });

  it('a working chat: Terminal asks; Keep working changes nothing; Switch anyway switches', async () => {
    const { user, store } = setup('working');
    await user.click(await screen.findByRole('radio', { name: CHAT_TERMINAL.copy.terminalLabel }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(CHAT_TERMINAL.switchGuard.working);
    expect(store.getState().terminals.p1 ?? []).toHaveLength(0);
    await user.click(screen.getByTestId('switch-keep'));
    await waitFor(() => expect(screen.queryByTestId('switch-guard')).toBeNull());
    expect(store.getState().terminals.p1 ?? []).toHaveLength(0);
    await user.click(screen.getByRole('radio', { name: CHAT_TERMINAL.copy.terminalLabel }));
    await user.click(await screen.findByTestId('switch-anyway'));
    await user.click(await screen.findByRole('button', { name: 'Open in terminal' })); // the existing one-writer heads-up follows
    await waitFor(() => expect(store.getState().terminals.p1 ?? []).toHaveLength(1));
  });

  it('Keep working is focused first and Esc keeps working', async () => {
    const { user, store } = setup('working');
    await user.click(await screen.findByRole('radio', { name: CHAT_TERMINAL.copy.terminalLabel }));
    await screen.findByTestId('switch-guard');
    expect(screen.getByTestId('switch-keep')).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('switch-guard')).toBeNull());
    expect(store.getState().terminals.p1 ?? []).toHaveLength(0);
  });

  it('an idle chat switches at once, no question', async () => {
    const { user, store } = setup('idle');
    await user.click(await screen.findByRole('radio', { name: CHAT_TERMINAL.copy.terminalLabel }));
    expect(screen.queryByTestId('switch-guard')).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Open in terminal' })); // only the existing one-writer heads-up, no busy question
    await waitFor(() => expect(store.getState().terminals.p1 ?? []).toHaveLength(1));
  });

  it('Terminal to Chat on a working chat asks too, and Switch anyway returns', async () => {
    const { user, client } = setup('working', true);
    await user.click(await screen.findByRole('radio', { name: CHAT_TERMINAL.copy.chatLabel }));
    await screen.findByTestId('switch-guard');
    expect(client.calls.map((c) => c.method)).not.toContain('session.returnToChat');
    await user.click(screen.getByTestId('switch-anyway'));
    await waitFor(() => expect(client.calls.map((c) => c.method)).toContain('session.returnToChat'));
  });

  it('the terminal view has no second Back to chat button next to the header switch', async () => {
    setup('idle', true);
    await screen.findByTestId('chat-terminal');
    expect(screen.queryByRole('button', { name: 'Back to chat' })).toBeNull();
    expect(screen.queryByText('Back to chat')).toBeNull();
  });
});

describe('IDX-1840: the chat menu, palette and sidebar path (chat action ops) asks too', () => {
  it('Show chat from the ops asks on a working chat and runs after Switch anyway', async () => {
    const { useChatActionOps } = await import('./useChatActionOps');
    const { useOpenInTerminalConfirm } = await import('./OpenInTerminalConfirm');
    const claude = makeProfile();
    const session = makeSession({ id: 's1', projectId: 'p1', providerSessionId: ID, status: 'working' });
    const client = createFakeHost({ 'session.returnToChat': () => ({ ...session, handoff: undefined }) });
    function Probe() {
      const handoff = useOpenInTerminalConfirm();
      const make = useChatActionOps(handoff);
      return <>{handoff.dialog}<button type="button" onClick={() => make('s1', { rename: () => undefined }).showChat()}>probe-show-chat</button></>;
    }
    const { user } = renderWithIdx(<Probe />, { client, state: { profiles: [claude], sessions: { s1: session }, projects: { p1: makeProject({ id: 'p1' }) } } });
    await user.click(screen.getByRole('button', { name: 'probe-show-chat' }));
    await screen.findByTestId('switch-guard');
    expect(client.calls.map((c) => c.method)).not.toContain('session.returnToChat');
    await user.click(screen.getByTestId('switch-anyway'));
    await waitFor(() => expect(client.calls.map((c) => c.method)).toContain('session.returnToChat'));
  });
});
